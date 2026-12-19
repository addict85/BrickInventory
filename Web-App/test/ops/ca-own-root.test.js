/**
 * The own root CA (scripts/ops/setup-ca.sh) applies only to BRICK_HOST,
 * its key does not stay lying around, and Caddy signs with the intermediate
 * only if ./caddy/ca is set up; without it Caddy only starts with
 * BRICK_TLS=acme or explicitly with CA_WITHOUT_NAME_CONSTRAINTS=yes. …
 *
 * Counter-checks (measured 03.11.2026, each alone):
 *   A  nameConstraints deleted from [wurzel] in setup-ca.sh → red:
 *      “even a stolen root key issues nothing foreign”
 *   B  `excluded;IP:…` deleted at the name → red: “a leaf for a
 *      foreign address fails at the root” (the leaf for 1.2.3.4 is valid)
 *   C  the root's key copied to $ORDNER → red: “a root for
 *      a name …” (root.key lies next to the four files for Caddy)
 *   D  in the startup script the query for /ca-own/intermediate.key deleted (always
 *      Caddy's CA) → red: “with own CA …”
 *   E  the root omitted in intermediate-chain.crt → red: “no key of the
 *      root …” (chain) and “Caddy ships the root along” (locally with
 *      Caddy 2.11.0 from `go install`; without Caddy only the first)
 *   F  (03.11.2026, no silent fallback) in the startup script the branch `else …
 *      exit 1` replaced by the fallback to Caddy's CA → red: “without own CA
 *      and without switch Caddy does not start”
 *   G  in the Caddyfile `issuer {$BRICK_TLS_ISSUER}` replaced by
 *      `issuer {$BRICK_TLS_ISSUER:internal}` → red: “without an issuer the Caddyfile is invalid” (only with Caddy)
 *   I  in setup-ca.sh the line “SHA-256 of the certificate …” deleted →
 *      red: “a root for a name …”
 *   J  with acme `rm -f /ca-root/root.crt` deleted → red: “public
 *      name with acme …” (the old root stays for /ca.crt)
 *   H  the fingerprint line in the startup script deleted → red: “the log names the fingerprint of the root”
 *   K  (14.11.2026, locally with Caddy 2.11.8) `reuse_private_keys` deleted in the Caddyfile
 *      → red: “Caddy keeps the key when renewing”
 *   L  in the startup script the fallback to zwischen.key deleted → red: “a CA set up before
 *      the English file names …” (BRICK_OWN_CA unset, Caddy does not start); the order of the two
 *      names swapped → red in the same test (`both` signs with zwischen.key)
 *   M  in setup-ca.sh the hard links to the old names deleted → red: “a root for a name …” (four
 *      files instead of seven)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const net = require('node:net');

/** A port nobody currently occupies; derived from the process number it hit occupied ones in the parallel CI run. */
const freePort = () =>
  new Promise(r => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = /** @type {import('node:net').AddressInfo} */ (s.address()).port;
      s.close(() => r(p));
    });
  });

const ROOT = path.join(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'ops', 'setup-ca.sh');
/** @param {...string} args */
const ossl = (...args) => spawnSync('openssl', args, { encoding: 'utf8' });

/** @param {string} dir @param {string} host */
function setUpAccount(dir, host, more = {}) {
  return spawnSync('sh', [SCRIPT, host], {
    encoding: 'utf8',
    cwd: path.dirname(dir),
    env: { PATH: process.env.PATH, CA_DIR: dir, ...more },
  });
}

/** A leaf that the intermediate (or `place`) issues for `san`; then the check against the root.
 * @param {string} dir
 * @param {string} san
 */
function leafValid(dir, san, place = { crt: `${dir}/intermediate.crt`, key: `${dir}/intermediate.key` }) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'blatt-'));
  try {
    ossl('genpkey', '-algorithm', 'EC', '-pkeyopt', 'ec_paramgen_curve:P-256', '-out', `${d}/b.key`);
    ossl('req', '-new', '-key', `${d}/b.key`, '-subj', '/CN=blatt', '-out', `${d}/b.csr`);
    fs.writeFileSync(`${d}/san.cnf`, `subjectAltName=${san}\n`);
    const x = ossl(
      'x509',
      '-req',
      '-in',
      `${d}/b.csr`,
      '-CA',
      place.crt,
      '-CAkey',
      place.key,
      '-CAcreateserial',
      '-CAserial',
      `${d}/serial`,
      '-days',
      '1',
      '-extfile',
      `${d}/san.cnf`,
      '-out',
      `${d}/b.crt`,
    );
    assert.equal(x.status, 0, x.stderr);
    const v = ossl('verify', '-CAfile', `${dir}/root.crt`, '-untrusted', place.crt, `${d}/b.crt`);
    return v.status === 0;
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
}

/** @param {Buffer | string | import('node:crypto').KeyObject} pem */
const public_key = pem => crypto.createPublicKey(pem).export({ type: 'spki', format: 'der' }).toString('base64');

const caddyScript = require('../helpers/compose').caddyStartScript;

test('openssl is there', () => assert.equal(ossl('version').status, 0, 'without openssl the CA cannot be checked'));

test('a root for a name: only this name, no IP addresses', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eigene-ca-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const dir = path.join(tmp, 'ca');
  const r = setUpAccount(dir, 'nas.example.lan');
  assert.equal(r.status, 0, r.stderr);
  // The same value the device shows on installation and Caddy in the log.
  const fp = new crypto.X509Certificate(fs.readFileSync(path.join(dir, 'root.crt'))).fingerprint256;
  assert.match(r.stdout, new RegExp(`SHA-256 of the certificate to compare on every device: ${fp}$`, 'm'));
  assert.deepEqual(fs.readdirSync(dir).sort(), [
    'intermediate-chain.crt',
    'intermediate.crt',
    'intermediate.key',
    'root.crt',
    'zwischen-kette.crt',
    'zwischen.crt',
    'zwischen.key',
  ]);
  // The old names for an operator's own compose file: the same files, not copies.
  for (const [old, now] of [
    ['zwischen.key', 'intermediate.key'],
    ['zwischen.crt', 'intermediate.crt'],
    ['zwischen-kette.crt', 'intermediate-chain.crt'],
  ])
    assert.equal(fs.statSync(path.join(dir, old)).ino, fs.statSync(path.join(dir, now)).ino, old);
  assert.equal(
    fs.statSync(path.join(dir, 'intermediate.key')).mode & 0o077,
    0,
    'the key of the intermediate is readable by others',
  );

  await t.test('a leaf for a foreign address fails at the root', () => {
    assert.equal(leafValid(dir, 'DNS:nas.example.lan'), true, 'the own name');
    assert.equal(leafValid(dir, 'DNS:www.bank.example'), false, 'a foreign name');
    assert.equal(leafValid(dir, 'IP:1.2.3.4'), false, 'an IP address');
  });

  await t.test('no key of the root in the folder for Caddy', () => {
    const root = public_key(fs.readFileSync(path.join(dir, 'root.crt')));
    for (const f of fs.readdirSync(dir)) {
      const content = fs.readFileSync(path.join(dir, f), 'utf8');
      if (!/PRIVATE KEY/.test(content)) continue;
      assert.ok(f === 'intermediate.key' || f === 'zwischen.key', f);
      assert.notEqual(public_key(crypto.createPrivateKey(content)), root, `${f} is the key of the root`);
    }
    const chain = fs
      .readFileSync(path.join(dir, 'intermediate-chain.crt'), 'utf8')
      .match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g);
    assert.deepEqual(
      chain.map(public_key),
      [public_key(fs.readFileSync(path.join(dir, 'intermediate.crt'))), root],
      'the chain is intermediate, then root',
    );
  });

  await t.test('an existing CA stays without RENEW=1, the root key only on request', () => {
    const prior = fs.readFileSync(path.join(dir, 'root.crt'), 'utf8');
    const again = setUpAccount(dir, 'nas.example.lan');
    assert.notEqual(again.status, 0);
    assert.equal(fs.readFileSync(path.join(dir, 'root.crt'), 'utf8'), prior);
    const store = path.join(tmp, 'wurzel.key');
    // An intermediate from before the English file names must not outlive a renewal.
    fs.rmSync(path.join(dir, 'zwischen.key'));
    fs.writeFileSync(path.join(dir, 'zwischen.key'), 'k\n', { mode: 0o600 });
    const fresh = setUpAccount(dir, 'nas.example.lan', { RENEW: '1', ROOT_KEY_TARGET: store });
    assert.equal(fresh.status, 0, fresh.stderr);
    assert.equal(
      fs.statSync(path.join(dir, 'zwischen.key')).ino,
      fs.statSync(path.join(dir, 'intermediate.key')).ino,
      'the old intermediate key stays',
    );
    assert.equal(
      public_key(crypto.createPrivateKey(fs.readFileSync(store))),
      public_key(fs.readFileSync(path.join(dir, 'root.crt'))),
    );
  });

  await t.test('even a stolen root key issues nothing foreign', () => {
    // An own intermediate without constraint, signed with the root's key.
    const store = path.join(tmp, 'wurzel.key'),
      evil = { crt: path.join(tmp, 'boese.crt'), key: path.join(tmp, 'boese.key') };
    ossl('genpkey', '-algorithm', 'EC', '-pkeyopt', 'ec_paramgen_curve:P-256', '-out', evil.key);
    ossl('req', '-new', '-key', evil.key, '-subj', '/CN=boese', '-out', `${evil.crt}.csr`);
    fs.writeFileSync(`${evil.crt}.cnf`, 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\n');
    const x = ossl(
      'x509',
      '-req',
      '-in',
      `${evil.crt}.csr`,
      '-CA',
      path.join(dir, 'root.crt'),
      '-CAkey',
      store,
      '-CAcreateserial',
      '-CAserial',
      `${evil.crt}.srl`,
      '-days',
      '1',
      '-extfile',
      `${evil.crt}.cnf`,
      '-out',
      evil.crt,
    );
    assert.equal(x.status, 0, x.stderr);
    assert.equal(leafValid(dir, 'DNS:nas.example.lan', evil), true, 'Precondition: the chain itself is valid');
    assert.equal(leafValid(dir, 'DNS:www.bank.example', evil), false, 'the root allows a foreign name');
    assert.equal(leafValid(dir, 'IP:1.2.3.4', evil), false, 'the root allows an IP address');
  });
});

test('a root for an IP address: only this address', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eigene-ca-ip-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const dir = path.join(tmp, 'ca');
  const r = setUpAccount(dir, '192.168.7.20');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(leafValid(dir, 'IP:192.168.7.20'), true);
  assert.equal(leafValid(dir, 'IP:192.168.7.21'), false);
  assert.equal(leafValid(dir, 'DNS:www.bank.example'), false);
});

test("the start script chooses own CA, acme or explicitly Caddy's CA — otherwise Caddy does not start", async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'caddy-start-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const caddysRoot = fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'ca-root-1.crt'), 'utf8');
  // withCa: false, true (setup-ca.sh today), 'legacy' (zwischen.* only) or 'both'.
  /** @param {boolean | string} withCa
   * @param {{ BRICK_TLS?: string, CA_WITHOUT_NAME_CONSTRAINTS?: string, ACME_EMAIL?: string }} [env]
   */
  const run = async (withCa, env = {}) => {
    const location = fs.mkdtempSync(path.join(tmp, 'lauf-'));
    const data = path.join(location, 'data/caddy/pki/authorities/local'),
      own = path.join(location, 'ca-own'),
      vol = path.join(location, 'vol');
    for (const d of [data, own, vol]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(data, 'root.crt'), caddysRoot);
    if (withCa) {
      fs.writeFileSync(path.join(own, 'root.crt'), 'eigene wurzel\n');
      if (withCa !== 'legacy') fs.writeFileSync(path.join(own, 'intermediate.key'), 'k\n');
      if (withCa === 'legacy' || withCa === 'both') fs.writeFileSync(path.join(own, 'zwischen.key'), 'k\n');
    }
    // As after switching to acme: the root from before is still in the volume.
    if (env.BRICK_TLS === 'acme') fs.writeFileSync(path.join(vol, 'root.crt'), 'alte wurzel\n');
    const script = caddyScript()
      .replaceAll('/data/', `${location}/data/`)
      .replaceAll('/ca-root', vol)
      .replaceAll('/ca-own/', `${own}/`)
      .replace(/exec caddy run .*/, `env > ${location}/umgebung; exec sleep 60`);
    const out = fs.openSync(path.join(location, 'aus'), 'w'),
      fail = fs.openSync(path.join(location, 'fehl'), 'w');
    const p = spawn('sh', ['-c', script], {
      detached: true,
      stdio: ['ignore', out, fail],
      env: {
        PATH: process.env.PATH,
        BRICK_TLS: 'internal',
        CA_WITHOUT_NAME_CONSTRAINTS: 'no',
        UPSTREAM_PROXY: 'none',
        BRICK_HOST: 'nas.example.lan',
        ...env,
      },
    });
    /** @type {number | null} */
    let ended = null;
    p.on('exit', c => {
      ended = c;
    });
    const done = () =>
      ended !== null ||
      (fs.existsSync(`${location}/umgebung`) &&
        (!withCa && env.BRICK_TLS === 'acme' ? true : fs.existsSync(`${vol}/root.crt`)) &&
        /fingerprint|^$/.test(fs.readFileSync(path.join(location, 'aus'), 'utf8') || ''));
    for (let i = 0; i < 80 && !done(); i++) await new Promise(r => setTimeout(r, 100));
    await new Promise(r => setTimeout(r, 200));
    try {
      process.kill(-p.pid, 'SIGKILL');
    } catch {
      /* already ended */
    }
    fs.closeSync(out);
    fs.closeSync(fail);
    const environment = fs.existsSync(`${location}/umgebung`) ? fs.readFileSync(`${location}/umgebung`, 'utf8') : null;
    /** @param {string} n */
    const value = n => environment?.match(new RegExp(`^${n}=(.*)$`, 'm'))?.[1];
    return {
      ended,
      ownDir: own,
      environment,
      stdout: fs.readFileSync(path.join(location, 'aus'), 'utf8'),
      stderr: fs.readFileSync(path.join(location, 'fehl'), 'utf8'),
      root: fs.existsSync(`${vol}/root.crt`) ? fs.readFileSync(`${vol}/root.crt`, 'utf8') : null,
      issuer: value('BRICK_TLS_ISSUER'),
      options: value('BRICK_TLS_OPTIONS'),
      own: environment?.includes('BRICK_OWN_CA=')
        ? environment.slice(environment.indexOf('BRICK_OWN_CA=')).split('\n').slice(0, 7).join('\n')
        : null,
    };
  };
  await t.test('without own CA and without switch Caddy does not start', async () => {
    const r = await run(false);
    assert.notEqual(r.ended, null, 'the script keeps running');
    assert.notEqual(r.ended, 0);
    assert.equal(r.environment, null, 'Caddy was started');
    assert.equal(r.root, null, 'the app gets Caddy’s unrestricted root');
    assert.match(r.stderr, /scripts\/ops\/setup-ca\.sh/);
    assert.match(r.stderr, /BRICK_TLS=acme/);
    assert.match(r.stderr, /CA_WITHOUT_NAME_CONSTRAINTS=yes/);
  });
  await t.test("Caddy's CA only with CA_WITHOUT_NAME_CONSTRAINTS=yes, with a warning", async () => {
    const r = await run(false, { CA_WITHOUT_NAME_CONSTRAINTS: 'yes' });
    assert.equal(r.ended, null, r.stderr);
    assert.deepEqual([r.root, r.issuer, r.options, r.own], [caddysRoot, 'internal', 'sign_with_root', null]);
    assert.match(r.stderr, /WARNING: Caddy's own CA without name constraints/);
    const older = await run(false, { CA_WITHOUT_NAME_CONSTRAINTS: 'ja' });
    assert.deepEqual([older.ended, older.issuer], [null, 'internal'], 'the older value ja still counts');
  });
  await t.test('the log names the fingerprint of the root', async () => {
    const r = await run(false, { CA_WITHOUT_NAME_CONSTRAINTS: 'yes' });
    const fp = new crypto.X509Certificate(caddysRoot).fingerprint256;
    assert.match(
      r.stdout,
      new RegExp(`SHA-256 fingerprint to compare on the device: ${fp}$`, 'm'),
      r.stdout + r.stderr,
    );
  });
  await t.test('with own CA: an intermediate signs, the app gets the own root', async () => {
    const r = await run(true);
    assert.deepEqual(
      [r.root, r.issuer, r.options, r.own],
      [
        'eigene wurzel\n',
        'internal',
        'ca local',
        `BRICK_OWN_CA=root {\ncert ${r.ownDir}/root.crt\n}\nintermediate {\ncert ${r.ownDir}/intermediate-chain.crt\nkey ${r.ownDir}/intermediate.key\n}`,
      ],
    );
    assert.doesNotMatch(r.stderr, /WARNING/);
  });
  await t.test('a CA set up before the English file names keeps signing; the new names win', async () => {
    const legacy = await run('legacy');
    assert.equal(legacy.ended, null, legacy.stderr);
    assert.equal(
      legacy.own,
      `BRICK_OWN_CA=root {\ncert ${legacy.ownDir}/root.crt\n}\nintermediate {\ncert ${legacy.ownDir}/zwischen-kette.crt\nkey ${legacy.ownDir}/zwischen.key\n}`,
    );
    const both = await run('both');
    assert.match(both.own ?? '', /key [^\n]*\/intermediate\.key\n/);
  });
  await t.test('public name with acme: no own CA needed, no root for the app', async () => {
    const r = await run(false, { BRICK_TLS: 'acme', ACME_EMAIL: 'betrieb@example.org' });
    assert.equal(r.ended, null, r.stderr);
    assert.deepEqual([r.root, r.issuer, r.options], [null, 'acme', 'email betrieb@example.org']);
    const withoutMail = await run(false, { BRICK_TLS: 'acme' });
    assert.deepEqual([withoutMail.issuer, withoutMail.options], ['acme', '']);
    const evil = await run(false, { BRICK_TLS: 'acme', ACME_EMAIL: 'a@b.ch }\n}\nhttp:// {' });
    assert.notEqual(evil.ended, null);
    assert.equal(evil.environment, null, 'an address with Caddyfile characters got through');
  });
});

const CADDY = process.env.CADDY_BIN || (spawnSync('caddy', ['version']).status === 0 ? 'caddy' : null);
// REQUIRE_CADDY=1 (CI): a missing Caddy is an error, not a silent skip.
if (!CADDY && process.env.REQUIRE_CADDY === '1') throw new Error('REQUIRE_CADDY=1, but no Caddy (CADDY_BIN)');

test('Caddy delivers the root along', { skip: !CADDY && 'no Caddy (CADDY_BIN)' }, async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'caddy-echt-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const dir = path.join(tmp, 'ca');
  assert.equal(setUpAccount(dir, 'nas.example.lan').status, 0);
  const port = await freePort(),
    port80 = await freePort();
  const file = fs
    .readFileSync(path.join(ROOT, 'Caddyfile'), 'utf8')
    .replace('https://{$BRICK_HOST} {', `https://{$BRICK_HOST}:${port} {`)
    .replace('http:// {', `http://:${port80} {`);
  fs.writeFileSync(path.join(tmp, 'Caddyfile'), file);
  let log = '';
  /** @param {boolean} withCa */
  const launch = withCa => {
    const p = spawn(CADDY, ['run', '--config', path.join(tmp, 'Caddyfile'), '--adapter', 'caddyfile'], {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: {
        PATH: process.env.PATH,
        XDG_DATA_HOME: path.join(tmp, withCa ? 'd1' : 'd2'),
        XDG_CONFIG_HOME: path.join(tmp, 'c'),
        BRICK_HOST: 'nas.example.lan',
        BRICK_BASE_URL: 'https://nas.example.lan',
        ...(withCa
          ? {
              BRICK_TLS_ISSUER: 'internal',
              BRICK_TLS_OPTIONS: 'ca local',
              BRICK_OWN_CA: `root {\ncert ${dir}/root.crt\n}\nintermediate {\ncert ${dir}/intermediate-chain.crt\nkey ${dir}/intermediate.key\n}`,
            }
          : { BRICK_TLS_ISSUER: 'internal', BRICK_TLS_OPTIONS: 'sign_with_root' }),
      },
    });
    p.stderr.on('data', d => {
      log = (log + d).slice(-3000);
    });
    return p;
  };
  // Under load (four test files in parallel) the first start with own CA takes longer than 10 s.
  /** @param {Buffer | null} ca */
  const chain = async ca => {
    for (let i = 0; i < 300; i++) {
      const r = await new Promise(done => {
        const s = tls.connect(
          { host: '127.0.0.1', port, servername: 'nas.example.lan', ca, rejectUnauthorized: !!ca },
          () => {
            /** @type {string[]} */
            const list = [];
            for (let c = s.getPeerCertificate(true); c && !list.includes(c.fingerprint256); c = c.issuerCertificate)
              list.push(c.fingerprint256);
            s.end();
            done({ ok: s.authorized, list });
          },
        );
        s.on('error', () => done(null));
      });
      if (r) return r;
      await new Promise(r => setTimeout(r, 100));
    }
    return null;
  };
  const p1 = launch(true);
  try {
    const root = fs.readFileSync(path.join(dir, 'root.crt'));
    const r = await chain(root);
    assert.ok(r, `Caddy does not answer:\n${log}`);
    assert.equal(r.ok, true, 'the client does not trust the chain with the own root');
    // Without `ca` the client adds nothing: this is the chain Caddy sends and the app pins.
    const sent = await chain(null);
    assert.equal(sent.list.length, 3, 'leaf, intermediate, root');
    assert.equal(sent.list[2], new crypto.X509Certificate(root).fingerprint256, 'the root is in the chain');
  } finally {
    p1.kill('SIGKILL');
  }
  await new Promise(r => setTimeout(r, 300));
  const p2 = launch(false);
  try {
    const r = await chain(null);
    assert.ok(r, `Caddy without its own CA does not answer:\n${log}`);
    assert.equal(r.list.length, 2, 'with CA_WITHOUT_NAME_CONSTRAINTS=yes: leaf and Caddy’s root');
  } finally {
    p2.kill('SIGKILL');
  }
});

test('without an issuer the Caddyfile is invalid', { skip: !CADDY && 'no Caddy (CADDY_BIN)' }, () => {
  /** @param {Record<string, string | undefined>} env */
  const adapt = env =>
    spawnSync(CADDY, ['adapt', '--config', path.join(ROOT, 'Caddyfile'), '--adapter', 'caddyfile'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, BRICK_HOST: 'nas.example.lan', BRICK_BASE_URL: 'https://nas.example.lan', ...env },
    });
  const without = adapt({});
  assert.notEqual(without.status, 0, 'without an issuer Caddy falls back to a default');
  for (const [issuer, options, expected] of /** @type {[string, string, object][]} */ ([
    ['internal', 'sign_with_root', { module: 'internal', sign_with_root: true }],
    ['internal', 'ca local', { module: 'internal', ca: 'local' }],
    ['acme', 'email a@example.org', { module: 'acme', email: 'a@example.org' }],
  ])) {
    const r = adapt({ BRICK_TLS_ISSUER: issuer, BRICK_TLS_OPTIONS: options });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout).apps.tls.automation.policies, [
      { subjects: ['nas.example.lan'], issuers: [expected], reuse_private_keys: true },
    ]);
  }
});

test('Caddy keeps the key when renewing', { skip: !CADDY && 'no Caddy (CADDY_BIN)' }, () => {
  for (const issuer of ['internal', 'acme']) {
    const r = spawnSync(CADDY, ['adapt', '--config', path.join(ROOT, 'Caddyfile'), '--adapter', 'caddyfile'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, BRICK_HOST: 'nas.example.lan', BRICK_TLS_ISSUER: issuer },
    });
    assert.equal(r.status, 0, r.stderr);
    const [policy] = JSON.parse(r.stdout).apps.tls.automation.policies;
    assert.equal(policy.reuse_private_keys, true, `${issuer}: a new key per renewal`);
  }
});
