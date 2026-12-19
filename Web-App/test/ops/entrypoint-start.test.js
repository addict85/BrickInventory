/**
 * The container start (data-permissions.sh, docker-entrypoint.sh) runs with stubbed commands.
 *
 * Counter-checks, each in data-permissions.sh: the first message removed → red “the startup says what it
 * does”; repair also in the clean case → red “the owner change does not run on every start”; default
 * `always` instead of `auto` → red “whoever needs it differently can set it”; `mkdir` without su-exec → red
 * “the service creates the created directories itself, not root”; the marker check replaced by `false` →
 * red “a normal start does not go through all files”; `|| true` removed from setzeMarke() → red
 * “the marker aborts no startup”; `-h` removed from the chown of /app/data → red “chown as root follows
 * no symlink”; `/app/cache` added to the mkdir list → red “the service creates the created directories
 * itself, not root” (outside the writable places).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// What root does to ./data is in data-permissions.sh (its own service before app and jobs).
const ep = fs.readFileSync(path.join(__dirname, '..', '..', 'data-permissions.sh'), 'utf8');

/**
 * Runs data-permissions.sh (or, as root, docker-entrypoint.sh) with /app replaced by a temporary
 * directory and stubs for id, chown, find, mkdir and su-exec. Stubs and the script write into one
 * log, so the order of messages and work is visible.
 * @param {{ env?: Record<string, string>, marker?: string, root?: boolean, findHit?: string, failSu?: boolean, failRepair?: boolean }} o
 */
function runPermissions(o = {}) {
  const os = require('node:os');
  const { spawnSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-perm-'));
  try {
    const app = path.join(dir, 'app');
    const bin = path.join(dir, 'bin');
    const log = path.join(dir, 'log');
    fs.mkdirSync(path.join(app, 'data'), { recursive: true });
    fs.mkdirSync(path.join(app, 'keys'), { recursive: true });
    fs.mkdirSync(bin);
    if (o.marker !== undefined) fs.writeFileSync(path.join(app, 'data', '.eigentuemer'), o.marker);
    /** @param {string} name @param {string} body */
    const stub = (name, body) =>
      fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "+ ${name} $*" >> '${log}'\n${body}\n`, { mode: 0o755 });
    stub('id', o.root ? 'echo 0' : 'echo 4242');
    stub('chown', '');
    stub('mkdir', '');
    // A search hits only when the foreign file lies below one of its starting points.
    stub(
      'find',
      `case "$*" in *-print*) for a in "$@"; do case "$a" in -*|!) break;; esac
        case "$FIND_HIT" in "$a"/*) printf '%s' "$FIND_HIT"; exit 0;; esac; done;;
        *-exec*) ${o.failRepair ? 'exit 1' : ':'};; esac`,
    );
    stub('su-exec', o.failSu ? 'exit 1' : '');
    /** @param {string} name */
    const script = name =>
      fs.writeFileSync(
        path.join(app, name),
        fs.readFileSync(path.join(__dirname, '..', '..', name), 'utf8').replaceAll('/app', app),
      );
    script('data-permissions.sh');
    script('docker-entrypoint.sh');
    const r = spawnSync(
      'sh',
      ['-c', `sh '${path.join(app, o.root ? 'docker-entrypoint.sh' : 'data-permissions.sh')}' >> '${log}' 2>&1`],
      {
        env: { PATH: `${bin}:/usr/bin:/bin`, FIND_HIT: (o.findHit ?? '').replaceAll('/app', app), ...o.env },
        encoding: 'utf8',
      },
    );
    const lines = fs.readFileSync(log, 'utf8').replaceAll(app, '/app').split('\n').filter(Boolean);
    return { status: r.status, lines, calls: lines.filter(line => line.startsWith('+ ')) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const repairs = (/** @type {string[]} */ calls) => calls.filter(line => /^\+ find .*-exec chown/.test(line));
const searches = (/** @type {string[]} */ calls) => calls.filter(line => /^\+ find .*-print -quit/.test(line));

test('the startup says what it does', () => {
  // The damage was not the waiting time but the silence: one cannot tell working from hanging.
  const { status, lines } = runPermissions();
  assert.equal(status, 0, lines.join('\n'));
  assert.match(
    lines[0],
    /^\[data-permissions\]/,
    `the start begins with work instead of a message:\n${lines.join('\n')}`,
  );
  assert.ok(lines.filter(line => line.startsWith('[data-permissions]')).length >= 2, 'the start says too little');
  assert.match(lines.at(-1), /^\[data-permissions\] fertig/, 'the end of the start is not announced');
});

test('the owner change does not run on every start', () => {
  // The recursive chown is a repair step: every inode change is a write on an SD card.
  const clean = runPermissions();
  assert.equal(clean.status, 0);
  assert.equal(searches(clean.calls).length, 1, 'without a marker the start must look first, once');
  assert.deepEqual(repairs(clean.calls), [], 'the repair step runs although nothing is foreign');
  const foreign = runPermissions({ findHit: '/app/data/images/x.jpg' });
  assert.equal(repairs(foreign.calls).length, 1, 'a foreign owner is found but not repaired');
});

test('whoever needs it differently can set it', () => {
  const never = runPermissions({ env: { BRICKINV_CHOWN: 'never' }, findHit: '/app/data/x' });
  assert.deepEqual([...searches(never.calls), ...repairs(never.calls)], [], 'never still searches or repairs');
  const always = runPermissions({ env: { BRICKINV_CHOWN: 'always' }, marker: '4242' });
  assert.equal(repairs(always.calls).length, 1, 'always does not force the repair');
  const auto = runPermissions({ marker: '4242' });
  assert.deepEqual(repairs(auto.calls), [], 'without BRICKINV_CHOWN the default is not auto');
});

test('the service creates the created directories itself, not root', () => {
  // That way they belong to it even after BRICKINV_CHOWN=never, and a symlink does not lead root outside.
  const { calls } = runPermissions({ env: { BRICKINV_CHOWN: 'never' } });
  assert.deepEqual(
    calls.filter(line => /^\+ mkdir/.test(line)),
    [],
    'root creates directories itself',
  );
  const made = calls.find(line => line.startsWith('+ su-exec brickinv mkdir -p')) ?? '';
  for (const d of ['instructions', 'uploads', 'images/sets', 'images/parts', 'images/minifigs'])
    assert.ok(made.split(' ').includes(`/app/data/${d}`), `/app/data/${d} is not created by the service: ${made}`);
  // The app container is read-only apart from ./data (compose-hardening.test.js).
  const outside = made
    .split(' ')
    .slice(5)
    .filter(d => !d.startsWith('/app/data/'));
  assert.deepEqual(outside, [], 'data-permissions.sh creates directories outside the writable places');
});

test('a normal start does not go through all files', () => {
  // The marker carries the UID: with it only images and instructions are searched; after a UID
  // change the search over everything runs again.
  const marked = searches(runPermissions({ marker: '4242' }).calls);
  assert.equal(marked.length, 1, 'with the marker images and instructions are not searched');
  assert.match(marked[0], /^\+ find \/app\/data\/images .*-xdev/, 'the marker saves nothing');
  assert.doesNotMatch(marked[0], /^\+ find \/app\/data -xdev/, 'the marker saves nothing');
  const other = searches(runPermissions({ marker: '1000' }).calls);
  assert.match(other[0] ?? '', /^\+ find \/app\/data -xdev/, 'a marker of another UID is trusted');
});

// Counter-check (seen red 05.12.2026): the find over images/instructions in the marker branch of
// data-permissions.sh replaced by `:` → red “a foreign image after the marker is repaired”.
test('a foreign image after the marker is repaired', () => {
  // Thumbs written under another UID with mode 0600 answered 500 in the finance table.
  const r = runPermissions({ marker: '4242', findHit: '/app/data/images/sets/1-1_thumb.jpg' });
  assert.equal(r.status, 0, r.lines.join('\n'));
  assert.equal(repairs(r.calls).length, 1, 'a foreign owner under images/ survives the marker');
});

// Counter-check (measured 10.12.2026): vouchers/ and uploads/ removed from the find in the marker
// branch → red: both cases (“EACCES … vouchers/2/1.pdf” on the NAS, the start repaired nothing).
test('a foreign voucher or upload after the marker is repaired', () => {
  for (const hit of ['/app/data/vouchers/2/1.pdf', '/app/data/uploads/a.csv']) {
    const r = runPermissions({ marker: '4242', findHit: hit });
    assert.equal(r.status, 0, r.lines.join('\n'));
    assert.equal(repairs(r.calls).length, 1, `a foreign owner at ${hit} survives the marker`);
  }
});

// Counter-check (seen red 05.12.2026): in berichtige() (data-permissions.sh) `|| true` after the
// find … -exec chown (its failure unchecked, as before) → red: no warning, and the marker is set.
test('a refused owner change names the command for the host', () => {
  // NFS with root_squash refuses root's chown; the start goes on, says what to run, and keeps searching.
  const r = runPermissions({ findHit: '/app/data/images/sets/1-1_thumb.jpg', failRepair: true });
  assert.equal(r.status, 0, r.lines.join('\n'));
  assert.ok(
    r.lines.some(line => /WARNUNG: 1 Eintraege/.test(line)),
    `no warning with the number:\n${r.lines.join('\n')}`,
  );
  assert.ok(
    r.lines.some(line => line.includes('chown -R 4242:4242 ')),
    'the command for the host is missing',
  );
  assert.match(r.lines.at(-1), /fertig, mit WARNUNG/);
  assert.deepEqual(
    r.calls.filter(line => line.includes('marke')),
    [],
    'the marker is set although the repair failed',
  );
});

test('the marker aborts no startup', () => {
  // On a read-only volume the marker cannot be written; with `set -e` that must not end the start.
  const { status, lines } = runPermissions({ failSu: true });
  assert.equal(status, 0, `a failed marker ends the start:\n${lines.join('\n')}`);
  assert.match(lines.at(-1), /fertig/);
});

test('chown as root follows no symlink', () => {
  // Without -h root would rewrite the TARGET of a symlink placed in /app/data, say /etc/passwd.
  const { status, calls } = runPermissions({ root: true, findHit: '/app/data/x' });
  assert.equal(status, 0);
  const chowns = calls.filter(line => /^\+ chown|-exec chown/.test(line));
  assert.ok(chowns.length >= 3, `only ${chowns.length} chown calls ran:\n${calls.join('\n')}`);
  assert.deepEqual(
    chowns.filter(line => !/chown -h /.test(line)),
    [],
    'chown without -h',
  );
});

/**
 * The whole data-permissions.sh with /app moved into a scratch folder and real find, mkdir and chmod;
 * `id` answers 424242, su-exec does not switch the user, chown only records its arguments.
 * @param {import('node:test').TestContext} t
 * @param {(data: string, folder: string) => void} prepare
 * @param {Record<string, string>} [env]
 */
function runWhole(t, prepare, env = {}) {
  const os = require('node:os');
  const { spawnSync } = require('node:child_process');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-whole-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const app = path.join(folder, 'app');
  const data = path.join(app, 'data');
  const bin = path.join(folder, 'bin');
  const chownLog = path.join(folder, 'chown.log');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(bin);
  /** @param {string} name @param {string} body */
  const stub = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  stub('id', 'echo 424242');
  stub('su-exec', 'shift\nexec "$@"');
  stub('chown', `for a in "$@"; do echo "$a"; done >> '${chownLog}'`);
  prepare(data, folder);
  const script = path.join(folder, 'data-permissions.sh');
  fs.writeFileSync(script, ep.replaceAll('/app', app));
  const r = spawnSync('sh', ['-c', `umask 022; sh '${script}'`], {
    env: { PATH: `${bin}:${process.env.PATH}`, ...env },
    encoding: 'utf8',
  });
  const chowned = fs.existsSync(chownLog) ? fs.readFileSync(chownLog, 'utf8').split('\n').filter(Boolean) : [];
  return { status: r.status, stderr: r.stderr, chowned, data, folder };
}

// Counter-check (seen red): in berichtige() `find -L` → red (the file behind the symlink is rewritten).
test('the repair step follows no symlink', t => {
  let outer = '';
  const r = runWhole(
    t,
    (data, folder) => {
      outer = path.join(folder, 'outside');
      fs.mkdirSync(path.join(data, 'images'), { recursive: true });
      fs.mkdirSync(outer);
      fs.writeFileSync(path.join(data, 'images', 'bild.jpg'), 'x');
      fs.writeFileSync(path.join(outer, 'passwd'), 'root');
      fs.symlinkSync(outer, path.join(data, 'verweis'));
    },
    { BRICKINV_CHOWN: 'always' },
  );
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.chowned.includes(path.join(r.data, 'images', 'bild.jpg')), r.chowned.join('\n'));
  assert.ok(r.chowned.includes(path.join(r.data, 'verweis')), 'the symlink itself belongs to the service');
  const behind = r.chowned.filter(
    line => line.startsWith(outer) || line.startsWith(path.join(r.data, 'verweis') + path.sep),
  );
  assert.deepEqual(behind, [], 'root changes a file behind the symlink');
  assert.ok(r.chowned.includes('-h'));
});

// Counter-check (measured 01.11.2026): setzeMarke again with `printf … > "$MARKE"`
// as root → red: “the marker does not write through a symlink”.
test('the marker does not write through a symlink', t => {
  let foreign = '';
  const r = runWhole(
    t,
    (data, folder) => {
      foreign = path.join(folder, 'fremd');
      fs.writeFileSync(foreign, 'unberuehrt');
      fs.symlinkSync(foreign, path.join(data, '.eigentuemer'));
    },
    { BRICKINV_CHOWN: 'always' },
  );
  assert.equal(r.status, 0, r.stderr);
  const mark = path.join(r.data, '.eigentuemer');
  assert.equal(fs.readFileSync(foreign, 'utf8'), 'unberuehrt');
  assert.equal(fs.lstatSync(mark).isSymbolicLink(), false);
  assert.equal(fs.readFileSync(mark, 'utf8'), '424242');
});

// Counter-checks (measured 04.11.2026, round 12 H2): after `umask 077` again
// `umask 022` → red (new folders 755); the chmod of the uploads deleted → red
// (old file 644).
test('what the service created and uploaded only it reads', t => {
  let previous = '';
  const r = runWhole(t, data => {
    previous = path.join(data, 'uploads', '3', 'rechnung.pdf');
    fs.mkdirSync(path.dirname(previous), { recursive: true });
    fs.writeFileSync(previous, '%PDF');
    fs.chmodSync(previous, 0o644);
    fs.chmodSync(path.dirname(previous), 0o755);
  });
  assert.equal(r.status, 0, r.stderr);
  /** @param {string} p */
  const rights = p => (fs.statSync(p).mode & 0o777).toString(8);
  assert.deepEqual(
    [rights(path.join(r.data, 'images', 'sets')), rights(previous), rights(path.dirname(previous))],
    ['700', '600', '700'],
  );
});

// Counter-checks (measured 11.11.2026, each alone): in the entrypoint `umask 077`
// deleted → red “the server creates files readable for others”; the query
// `[ "$(id -u)" = 0 ]` replaced by `true` → red “without root no path via
// data-permissions and su-exec” (the root branch looks for /app/data-permissions.sh).
test('started as brickinv the entrypoint goes directly to the server without a root step', t => {
  const os = require('node:os');
  const { spawnSync } = require('node:child_process');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-einstieg-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const bin = path.join(folder, 'bin');
  fs.mkdirSync(bin);
  // compose.yaml starts app and jobs with `user: brickinv`; `id` and `node` stand in for that here.
  fs.writeFileSync(path.join(bin, 'id'), '#!/bin/sh\necho 100\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'node'), '#!/bin/sh\necho "umask=$(umask) node $*"\n', { mode: 0o755 });
  const r = spawnSync('sh', [path.join(__dirname, '..', '..', 'docker-entrypoint.sh')], {
    cwd: folder,
    encoding: 'utf8',
    env: { PATH: `${bin}:/usr/bin:/bin`, ROLE: 'web' },
  });
  assert.equal(r.status, 0, `without root no path via data-permissions and su-exec: ${r.stderr}`);
  assert.match(
    r.stdout,
    /^umask=0077 node dist\/server\.js$/m,
    `the server creates files readable by others: ${r.stdout}`,
  );
  assert.doesNotMatch(r.stdout + r.stderr, /data-permissions|Datenverzeichnisse/, 'as brickinv no root step runs');
});
