/**
 * src/infra/fetch.ts against a real TLS server on 127.0.0.1: redirects
 * with relative, http and foreign addresses, loops, too large bodies and
 * silence must not end the process; they become FetchError.
 * downloadSetImage runs via an agent that directs every host to the test server
 * — so the test sees the real caller, not only the helper.
 *
 * Counter-checks (measured on 01.11.2026):
 *   A  in src/images/setImages.ts the old fetch (https.get that
 *      follows res.headers.location unchecked) brought back → red: “downloadSetImage
 *      survives every redirect" (uncaughtException ERR_INVALID_URL)
 *   B  in fetch.ts the host list only checked for the start address
 *      (nextRedirect without o.hosts, redirectHop() only at u === start) → red:
 *      “foreign host is rejected" and “downloadSetImage survives …"
 *   C  in fetch.ts the count in the data handler of fetchHttps removed → red:
 *      “body without length over the limit"
 *   D  in externalAddresses.ts the header filter on host change removed → red:
 *      “Authorization does not stay on host change"
 *   E  (11.12.2026) in fetch.ts `lookup: publicLookup` dropped from the pooled agent and its requests → red:
 *      “the connection pool resolves through publicLookup too” ('network' instead of 'address')
 *   F  (02.01.2027) in fetch.ts `r.resume?.()` instead of `r.destroy?.()` for a redirect, or in dropResponse() → red:
 *      “a body nobody reads ends with its connection” (that connection stays open)
 * The requests reach the test server through a global agent that connects to 127.0.0.1 itself: fetch.ts
 * takes no agent of the caller, and publicLookup would refuse localhost.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const net = require('node:net');
const tls = require('node:tls');

const _req = require('../helpers/sources').buildAndRequire();
const { portOf } = require('../helpers/server');
const { until } = require('../helpers/time');
const { fetchHttps, openHttps, FetchError } = _req('src/infra/fetch.js');
const { downloadSetImage } = _req('src/images/setImages.js');
const { SET_IMAGES_DIR } = _req('src/infra/appPaths.js');

const FIX = path.join(__dirname, '..', 'fixtures');
const key = fs.readFileSync(path.join(FIX, 'fetch-test.key'));
const cert = fs.readFileSync(path.join(FIX, 'fetch-test.crt'));
const IMAGE = Buffer.alloc(600, 0xff);

let port = 0;
/** @type {{ host?: string, path?: string, auth: string | null }[]} */
const seen = [];
/** Endless bodies whose connection is over. @type {(string | undefined)[]} */
const ended = [];
const server = https.createServer({ key, cert }, (req, res) => {
  seen.push({ host: req.headers.host, path: req.url, auth: req.headers.authorization || null });
  /** @param {string} target */
  const redirect = target => {
    res.writeHead(302, { Location: target });
    res.end();
  };
  switch ((req.url ?? '').split('?')[0]) {
    case '/relativ':
      return redirect('/bild.jpg');
    case '/http':
      return redirect(`http://localhost:${port}/bild.jpg`);
    case '/fremd':
      return redirect(`https://example.org:${port}/bild.jpg`);
    case '/ohne-ziel':
      res.writeHead(302);
      return res.end();
    case '/kaputt':
      return redirect('https://[::1');
    case '/schleife':
      return redirect('/schleife');
    case '/wechsel':
      return redirect(`https://127.0.0.1:${port}/echo`);
    case '/echo':
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ auth: req.headers.authorization || null }));
    case '/gross-angesagt':
      res.writeHead(200, { 'Content-Length': String(5000) });
      return res.end(Buffer.alloc(5000));
    case '/gross-still':
      res.writeHead(200);
      res.write(Buffer.alloc(800));
      return res.end(Buffer.alloc(800));
    case '/endless-redirect':
    case '/endless-error': {
      res.writeHead((req.url ?? '').includes('redirect') ? 302 : 503, { Location: '/bild.jpg' });
      const more = setInterval(() => res.write(Buffer.alloc(64 * 1024)), 5);
      res.on('close', () => {
        clearInterval(more);
        ended.push(req.url);
      });
      return;
    }
    case '/still':
      return;
    case '/bild.jpg':
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      return res.end(IMAGE);
    default:
      res.writeHead(404);
      res.end();
  }
});

/** Every connection lands at the test server; SNI and certificate verification stay real. An IP literal
 * gets no SNI (RFC 6066), as in Node's own agent; newer Node versions refuse it. */
class Redirector extends https.Agent {
  /** @param {import('node:https').RequestOptions} opt @param {(err: Error | null, stream: import('node:stream').Duplex) => void} [cb] */
  createConnection(opt, cb) {
    const name = opt.servername || opt.host;
    return tls.connect(
      /** @type {tls.ConnectionOptions} */ ({
        ...opt,
        host: '127.0.0.1',
        port,
        ca: cert,
        servername: net.isIP(name ?? '') ? '' : name,
      }),
      /** @type {() => void} */ (cb),
    );
  }
}

const opt = (more = {}) => ({ hosts: [`localhost:${port}`], maxBytes: 1000, timeoutMs: 3000, ...more });
const originalAgent = https.globalAgent;
const basis = () => `https://localhost:${port}`;

test.before(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', () => r(null)));
  port = portOf(server);
  https.globalAgent = new Redirector();
});
test.after(() => {
  https.globalAgent.destroy();
  https.globalAgent = originalAgent;
  server.closeAllConnections();
  server.close();
});

/** @param {Promise<unknown>} promise */
async function reason(promise) {
  try {
    await promise;
  } catch (e) {
    if (!(e instanceof FetchError)) throw new Error(`no FetchError: ${e}`);
    return /** @type {{ reason: unknown }} */ (e).reason;
  }
  assert.fail('no error');
}

test('a relative redirect is resolved against the starting address', async () => {
  const r = await fetchHttps(`${basis()}/relativ`, opt());
  assert.equal(r.status, 200);
  assert.equal(r.url, `${basis()}/bild.jpg`);
  assert.equal(r.body.length, IMAGE.length);
});

// Counter-check (measured 02.11.2026): in fetch.ts the condition “only GET follows”
// removed → red (the POST lands as GET on /bild.jpg, status 200).
test('a POST follows no redirect', async () => {
  const prior = seen.length;
  const r = await fetchHttps(`${basis()}/relativ`, opt({ method: 'POST', bodyText: '{"a":1}' }));
  assert.equal(r.status, 302);
  assert.deepEqual(
    seen.slice(prior).map(g => g.path),
    ['/relativ'],
  );
});

test('http redirect, missing and unreadable target are rejected', async () => {
  for (const path of ['/http', '/ohne-ziel', '/kaputt'])
    assert.equal(await reason(fetchHttps(`${basis()}${path}`, opt())), 'redirect', path);
});

test('a foreign host is rejected', async () => {
  const prior = seen.length;
  assert.equal(await reason(fetchHttps(`${basis()}/fremd`, opt())), 'redirect');
  assert.equal(
    seen.slice(prior).filter(g => (g.host ?? '').startsWith('example.org')).length,
    0,
    'foreign host was fetched',
  );
});

test('a start address outside the list or without https does not go out', async () => {
  const prior = seen.length;
  assert.equal(await reason(fetchHttps(`http://localhost:${port}/bild.jpg`, opt())), 'address');
  assert.equal(await reason(fetchHttps(`https://127.0.0.1:${port}/bild.jpg`, opt())), 'address');
  assert.equal(await reason(fetchHttps('kein url', opt())), 'address');
  assert.equal(seen.length, prior);
});

test('a redirect loop ends at the limit', async () => {
  const prior = seen.length;
  assert.equal(await reason(fetchHttps(`${basis()}/schleife`, opt({ redirects: 3 }))), 'redirect');
  assert.equal(seen.length - prior, 4);
});

test('Authorization does not stay on a host change', async () => {
  const r = await fetchHttps(
    `${basis()}/wechsel`,
    opt({
      hosts: [`localhost:${port}`, `127.0.0.1:${port}`],
      headers: { Authorization: 'key geheim', Cookie: 'a=b' },
    }),
  );
  assert.equal(JSON.parse(r.body.toString()).auth, null);
  assert.equal(seen.find(g => g.path === '/wechsel')?.auth, 'key geheim', 'the first hop carries the key');
});

test('body above the limit, announced or without a length', async () => {
  assert.equal(await reason(fetchHttps(`${basis()}/gross-angesagt`, opt())), 'too-large');
  assert.equal(
    await reason(fetchHttps(`${basis()}/gross-still`, opt())),
    'too-large',
    'Body without length header above the limit',
  );
  const a = await openHttps(`${basis()}/gross-still`, opt());
  const error = await new Promise(done => {
    const s = a.stream();
    s.resume();
    s.on('error', done);
    s.on('end', () => done(null));
  });
  assert.equal(error?.reason, 'too-large', 'the stream does not end with an error');
});

test('the connection pool resolves through publicLookup too', async () => {
  assert.equal(await reason(fetchHttps(`${basis()}/bild.jpg`, opt({ keepAlive: true }))), 'address');
});

test('a body nobody reads ends with its connection', async () => {
  const r = await fetchHttps(`${basis()}/endless-redirect`, opt());
  assert.equal(r.body.length, IMAGE.length, 'the redirect is still followed');
  const a = await openHttps(`${basis()}/endless-error`, opt());
  assert.equal(a.status, 503);
  a.discard();
  await until(() => ended.length === 2, 5_000);
  assert.deepEqual(ended, ['/endless-redirect', '/endless-error']);
});

test('a silent server runs into the timeout', async () => {
  assert.equal(await reason(fetchHttps(`${basis()}/still`, opt({ timeoutMs: 300 }))), 'time_limit');
});

test('downloadSetImage survives every redirect', async t => {
  const original = https.globalAgent;
  https.globalAgent = new Redirector();
  const nr = `abruftest-${process.pid}`;
  const file = path.join(SET_IMAGES_DIR, `${nr}.jpg`);
  fs.mkdirSync(SET_IMAGES_DIR, { recursive: true });
  t.after(() => {
    https.globalAgent.destroy();
    https.globalAgent = original;
    fs.rmSync(file, { force: true });
  });
  for (const path of ['/http', '/fremd', '/ohne-ziel', '/kaputt', '/schleife'])
    assert.equal(await downloadSetImage(`https://cdn.rebrickable.com${path}`, nr), null, path);
  assert.equal(fs.existsSync(file), false);
  assert.equal(await downloadSetImage('https://cdn.rebrickable.com/relativ', nr), `/images/sets/${nr}.jpg`);
  assert.equal(fs.readFileSync(file).length, IMAGE.length);
});
