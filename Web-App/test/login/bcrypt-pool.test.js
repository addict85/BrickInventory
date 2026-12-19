/**
 * bcrypt computes in worker threads (src/account/credentials/bcryptPool.ts, security review
 * round 13, H1): the main thread stays responsive during the checks, an
 * idle worker does not keep the process alive, and without a worker file
 * the main thread computes as before.
 *
 * Counter-checks (measured 04.11.2026, each alone):
 *   A  newPool() always computes in the main thread (`hauptthread = true`) → red (busy share
 *      since 30.11.2026, robust under load):
 *      “computes in the worker …”, “the main thread stays responsive” and “login checks old bcrypt hashes via the pool”
 *   B  in naechster() `w.unref()` deleted → red: “an idle worker …”
 *   C  passwordFits() calls bcrypt.compare in the main thread again → red: “login checks old bcrypt hashes via the pool”
 *   D  in naechster() the idle timer deleted → red: “an idle
 *      worker ends after the idle time” (1 instead of 0 workers)
 *   E  bcryptWorkers() without the upper limit 4 → red: “without a worker file the main thread computes”;
 *      without `quota` → red: “64 cores, quota 1”
 *   F  quotaCores() reads only cgroup v1 → red: “cgroup v2: 1.5 cores”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const os = require('node:os');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..', '..');
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { newPool } = _req('src/account/credentials/bcryptPool.js');
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));

/** Share of the time the main thread's event loop was busy (not waiting) while `work` ran. Load
 *  elsewhere on the machine stretches both phases alike, unlike a delay measured in milliseconds.
 * @param {() => Promise<unknown>} work
 */
async function busyShare(work) {
  const before = performance.eventLoopUtilization();
  await work();
  return performance.eventLoopUtilization(before).utilization;
}

test('computes in the worker and correctly', async t => {
  const pool = newPool(2);
  t.after(() => pool.finish());
  const hash = await pool.hash('Geheim-2026', 4);
  assert.equal(await pool.compare('Geheim-2026', hash), true);
  assert.equal(await pool.compare('falsch', hash), false);
  assert.equal(await pool.compare('egal', 'x'), false, 'a broken hash is not a match');
  assert.equal(bcrypt.compareSync('Geheim-2026', hash), true, 'the hash is an ordinary bcrypt hash');
  assert.deepEqual(pool.state(), { worker: 1, free: 1, waiting: 0, mainThread: false }, 'computes in the worker …');
});

test('the main thread stays responsive', async t => {
  const pool = newPool(2);
  t.after(() => pool.finish());
  const hash = bcrypt.hashSync('Geheim-2026', 12);
  await pool.compare('aufwaermen', hash);
  /** @param {(pw: string, hash: string) => Promise<boolean>} f */
  const four = f => Promise.all([1, 2, 3, 4].map(() => f('Geheim-2026', hash)));
  const inMainThread = await busyShare(() => four(bcrypt.compare));
  const inPool = await busyShare(() => four(pool.compare));
  console.log(
    `  ℹ event loop busy: main thread ${(inMainThread * 100).toFixed(0)} %, pool ${(inPool * 100).toFixed(0)} %`,
  );
  assert.ok(inMainThread >= 0.5, `Precondition: bcryptjs keeps the main thread busy (${inMainThread})`);
  assert.ok(inPool < 0.25, `the main thread stays responsive: busy ${inPool} versus ${inMainThread}`);
});

test('without a worker file the main thread computes', async () => {
  const pool = newPool(2, path.join(os.tmpdir(), `bcrypt-arbeiter-${process.pid}-fehlt.js`));
  assert.equal(await pool.compare('a', bcrypt.hashSync('a', 4)), true);
  assert.equal(pool.state().mainThread, true);
});

test('an idle worker does not keep the process alive', () => {
  const code = `const { newPool } = require(${JSON.stringify(path.join(S.DIST, 'src/account/credentials/bcryptPool.js'))});
    newPool(1).hash('x', 4).then((h) => console.log(h.length));`;
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: 15_000 });
  assert.equal(r.signal, null, 'an idle worker …: the process did not end by itself');
  assert.equal(r.stdout.trim(), '60', r.stderr);
});

test('login checks old bcrypt hashes via the pool', async () => {
  const { bcryptPool } = _req('src/account/credentials/hashLimit.js');
  const { passwordFits } = _req('src/account/credentials/passwordHash.js');
  assert.equal(await passwordFits('Geheim-2026', bcrypt.hashSync('Geheim-2026', 4)), true);
  assert.ok(bcryptPool.state().worker >= 1 && !bcryptPool.state().mainThread, JSON.stringify(bcryptPool.state()));
  await bcryptPool.finish();
});

test('an idle worker ends after the idle time', async t => {
  const pool = newPool(2, undefined, 200);
  t.after(() => pool.finish());
  await pool.hash('x', 4);
  assert.equal(pool.state().worker, 1, 'Precondition: a worker was computing');
  for (let i = 0; i < 100 && pool.state().worker > 0; i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(pool.state().worker, 0, 'an idle worker ends after the idle time');
  assert.equal(await pool.compare('x', await pool.hash('x', 4)), true, 'afterwards a new one is created');
  assert.deepEqual(pool.state(), { worker: 1, free: 1, waiting: 0, mainThread: false });
});

test('the number of workers is capped', () => {
  const { bcryptWorkers: bcryptWorker, quotaCores } = _req('src/account/credentials/hashLimit.js');
  const { loadConfig } = _req('src/infra/config.js');
  assert.equal(bcryptWorker(null, 64, null), 4, '64 cores without a quota');
  assert.equal(bcryptWorker(null, 64, 1), 2, '64 cores, quota 1');
  assert.equal(bcryptWorker(null, 3, null), 3);
  assert.equal(bcryptWorker(loadConfig({ BCRYPT_WORKERS: '8' }).bcryptWorker, 64, 2), 8, 'the variable applies');
  assert.equal(loadConfig({}).bcryptWorker, null);
  assert.throws(() => loadConfig({ BCRYPT_WORKERS: '0' }), /BCRYPT_WORKERS="0"/, 'an invalid value stops the startup');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cgroup-'));
  /** @param {string} f @param {string} content */
  const t = (f, content) => {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), content);
  };
  try {
    assert.equal(quotaCores(root), null, 'no quota without files');
    t('cpu/cpu.cfs_quota_us', '50000\n');
    t('cpu/cpu.cfs_period_us', '100000\n');
    assert.equal(quotaCores(root), 1, 'cgroup v1: halber Kern');
    t('cpu/cpu.cfs_quota_us', '-1\n');
    assert.equal(quotaCores(root), null, 'cgroup v1 without a quota');
    t('cpu.max', '150000 100000\n');
    assert.equal(quotaCores(root), 2, 'cgroup v2: 1.5 cores');
    t('cpu.max', 'max 100000\n');
    assert.equal(quotaCores(root), null, 'cgroup v2 without a quota');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
