/**
 * downloadFile (clients/rebrickable.ts) fetches instructions and images onto the
 * disk, from where they go to all accounts. Only over https, and a file
 * over the limit is aborted in the stream and not stored.
 *
 * https.get is intercepted: the test sees what would be fetched and
 * delivers the response itself.
 *
 * Counter-checks (measured on 30.10.2026):
 *   A  the check `url.startsWith('https://')` removed and again `http`
 *      for http addresses → red: “an http address is fetched”
 *   B  the abort in the data handler removed → red: “above the limit: aborted in the stream, nothing stored”
 *   C  (05.12.2026) again `if (fs.existsSync(destPath)) return true` → red: “an empty file in place
 *      is fetched again”
 *   D  (05.12.2026) the `.part` name replaced by destPath → red: “the target only appears complete”
 *      (also “below the limit: stored”: the clean-up then removes the target)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const http = require('node:http');
const { PassThrough } = require('node:stream');
const { EventEmitter } = require('node:events');

const _req = require('../helpers/sources').buildAndRequire();
const { downloadFile } = _req('clients/rebrickable.js');

/** Intercept https.get and http.get; `antwort(url)` returns { status, head, teile }.
 * @param {import('node:test').TestContext} t
 * @param {(url: string) => { status: number, head?: Record<string, string>, parts?: unknown[] }} response
 */
function intercept(t, response) {
  const original = { https: https.get, http: http.get };
  /** @type {string[]} */
  const fetched = [];
  /** @param {string} url @param {unknown} _opt @param {(res: unknown) => void} cb */
  const fang = (url, _opt, cb) => {
    fetched.push(String(url));
    const req = /** @type {any} */ (new EventEmitter());
    req.setTimeout = () => req;
    req.destroy = () => {};
    const a = response(String(url));
    const res = /** @type {any} */ (new PassThrough());
    res.statusCode = a.status;
    res.headers = a.head || {};
    setImmediate(() => {
      cb(res);
      (async () => {
        for (const part of a.parts || []) {
          if (res.destroyed) return;
          res.write(part);
          await new Promise(r => setImmediate(r));
        }
        res.end();
      })();
    });
    return req;
  };
  /** @type {any} */ (https).get = fang;
  /** @type {any} */ (http).get = fang;
  t.after(() => {
    https.get = original.https;
    http.get = original.http;
  });
  return fetched;
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-download-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
/** @param {string} name */
const target = name => path.join(dir, name);

test('only https', async t => {
  const fetched = intercept(t, () => ({ status: 200, parts: [Buffer.alloc(500, 1)] }));
  assert.equal(await downloadFile('http://cdn.rebrickable.com/media/x.pdf', target('a.pdf')), false);
  assert.deepEqual(fetched, [], 'an http address is fetched');
  assert.equal(fs.existsSync(target('a.pdf')), false);
});

test('a redirect to http is not followed', async t => {
  const fetched = intercept(t, (/** @type {string} */ u) =>
    u.endsWith('/start.pdf')
      ? { status: 302, head: { location: 'http://cdn.rebrickable.com/ziel.pdf' } }
      : { status: 200, parts: [Buffer.alloc(500, 1)] },
  );
  assert.equal(await downloadFile('https://cdn.rebrickable.com/start.pdf', target('b.pdf')), false);
  assert.equal(fetched.length, 1);
});

test('above the limit: aborted in the stream, nothing stored', async t => {
  intercept(t, () => ({ status: 200, parts: Array.from({ length: 50 }, () => Buffer.alloc(1000, 2)) }));
  assert.equal(await downloadFile('https://cdn.rebrickable.com/gross.pdf', target('c.pdf'), 10_000), false);
  await new Promise(r => setTimeout(r, 50));
  assert.equal(fs.existsSync(target('c.pdf')), false, 'the oversized file is on disk');
});

test('Content-Length above the limit: not even written', async t => {
  intercept(t, () => ({ status: 200, head: { 'content-length': '999999' }, parts: [Buffer.alloc(500, 1)] }));
  assert.equal(await downloadFile('https://cdn.rebrickable.com/gross2.pdf', target('d.pdf'), 10_000), false);
  assert.equal(fs.existsSync(target('d.pdf')), false);
});

test('below the limit: stored', async t => {
  intercept(t, () => ({ status: 200, parts: [Buffer.alloc(3000, 3), Buffer.alloc(3000, 4)] }));
  assert.equal(await downloadFile('https://cdn.rebrickable.com/klein.pdf', target('e.pdf'), 10_000), true);
  assert.equal(fs.statSync(target('e.pdf')).size, 6000);
});

test('an empty file in place is fetched again', async t => {
  // A stub stopped every later download: the shortcut only asked whether the name exists.
  fs.writeFileSync(target('f.jpg'), '');
  const fetched = intercept(t, () => ({ status: 200, parts: [Buffer.alloc(500, 5)] }));
  assert.equal(await downloadFile('https://cdn.rebrickable.com/media/f.jpg', target('f.jpg')), true);
  assert.equal(fetched.length, 1);
  assert.equal(fs.statSync(target('f.jpg')).size, 500);
});

test('the target only appears complete', async t => {
  // The image route delivers what lies under the name; a half-written file went out as a broken image.
  intercept(t, () => ({ status: 200, parts: Array.from({ length: 40 }, () => Buffer.alloc(100, 6)) }));
  let done = false;
  const sizes = new Set();
  const run = downloadFile('https://cdn.rebrickable.com/media/g.jpg', target('g.jpg')).finally(() => {
    done = true;
  });
  while (!done) {
    if (fs.existsSync(target('g.jpg'))) sizes.add(fs.statSync(target('g.jpg')).size);
    await new Promise(r => setImmediate(r));
  }
  assert.equal(await run, true);
  assert.deepEqual(
    [...sizes].filter(n => n !== 4000),
    [],
    'a half-written file is visible under the name',
  );
  assert.deepEqual(
    fs.readdirSync(dir).filter(f => f.startsWith('g.jpg.')),
    [],
    'the temporary file stays behind',
  );
});
