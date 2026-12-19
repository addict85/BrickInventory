/**
 * How the server words what went wrong (src/infra/error.ts) and how a log call becomes one line
 * (src/infra/log.ts split, requestId): every thrown value gets a message, only domain errors reach a
 * client with their sentence, a missing file is no warning, and a log line never breaks or grows
 * without bound. Without a server; the log goes into an installed sink.
 *
 * Counter-checks (19.12.2026, each alone):
 *   A  errorMessage without the `String(e) || …` fallback → red “errorMessage: every thrown value …”
 *      (an empty array gave '')
 *   B  publicError passes any error code on → red “publicError: only domain codes …” (EACCES reached the client)
 *   C  withoutMissingFile logs ENOENT too → red “fallbacks: a missing file is the goal …”
 *   D  split() without oneLine() → red “split: one call stays one line …”
 *   E  requestId accepts any string → red “requestId: a client's id …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const E = _req('src/infra/error.js');
const L = _req('src/infra/log.js');

/** Installs a sink for the log lines of one test. @param {import('node:test').TestContext} t */
function logLines(t) {
  /** @type {string[]} */
  const lines = [];
  const back = L.installLog({
    out: (/** @type {string} */ line) => lines.push(line),
    err: (/** @type {string} */ line) => lines.push(line),
    now: () => 0,
  });
  t.after(back);
  return lines;
}

test('errorMessage: every thrown value gets a message', () => {
  for (const [e, want] of /** @type {[unknown, string][]} */ ([
    [new Error('kaputt'), 'kaputt'],
    [new Error(''), 'Error'],
    ['Text', 'Text'],
    ['', 'unknown error'],
    [{ message: 'vom Objekt' }, 'vom Objekt'],
    [{ message: 5 }, '[object Object]'],
    [null, 'unknown error'],
    [undefined, 'unknown error'],
    [[], 'unknown error'],
    [42, '42'],
  ]))
    assert.equal(E.errorMessage(e), want, String(e));
  assert.equal(E.errorCode({ code: 'E1' }), 'E1');
  assert.equal(E.errorCode({ code: 7 }), '7');
  assert.equal(E.errorCode({ code: {} }), undefined);
  assert.equal(E.errorCode(null), undefined);
  assert.equal(E.errorCode('x'), undefined);
  assert.equal(E.textBefore('a:b:c', ':'), 'a');
  assert.equal(E.textBefore('', ':'), '');
});

test('publicError: only domain codes reach the client, in its language', t => {
  const lines = logLines(t);
  const en = { headers: { 'accept-language': 'en-US,de;q=0.5' } };
  assert.deepEqual(E.publicError({ code: 'not_found' }, 'test:public', en), { code: 'not_found', error: 'Not found' });
  assert.deepEqual(E.publicError({ code: 'csv_skipped', vars: { count: 1, rows: '7' } }, 'test:public', en), {
    code: 'csv_skipped',
    error: '1 row(s) skipped (row 7)',
  });
  assert.equal(lines.length, 0, 'a domain error is no warning');
  const secret = Object.assign(new Error('open /srv/data/key'), { code: 'EACCES' });
  assert.deepEqual(E.failedRow(secret, 'test:public', en), {
    success: false,
    code: 'internal_error',
    error: 'Internal error — see the server log for details.',
  });
  assert.equal(E.publicError(new Error('x'), 'test:public').code, 'internal_error', 'without a request: German');
  assert.ok(
    lines.some(l => l.includes('[continue-despite-error] test:public') && l.includes('/srv/data/key')),
    lines.join('\n'),
  );
});

test('fallbacks: a missing file is the goal, other errors leave a trace', t => {
  const lines = logLines(t);
  assert.equal(E.withoutMissingFile('test:file')({ code: 'ENOENT' }), undefined);
  assert.equal(lines.length, 0, 'ENOENT is no warning');
  assert.equal(E.withoutMissingFile('test:file', 7)(new Error('EIO')), 7);
  assert.equal(E.reportAndDeliver('test:spare', 'ersatz')('nur Text'), 'ersatz');
  E.logAndContinue('test:null')(null);
  E.reportError('test:report', { message: 'als Objekt' });
  const text = lines.join('\n');
  for (const part of ['test:file', 'EIO', 'test:spare: nur Text', 'test:null: null', 'test:report: als Objekt'])
    assert.ok(text.includes(part), `${part} missing in:\n${text}`);
  // Outside a transaction a fallback is allowed: nothing is thrown.
  E.checkFallbackInTransaction('test:tx', new Error('x'));
});

test('split: one call stays one line, with its context apart', () => {
  assert.deepEqual(L.split(['a', { x: 1 }]), { message: 'a', context: { x: 1 } });
  assert.deepEqual(L.split([{ x: 1 }]), { message: '{"x":1}' }, 'a lone object is the message');
  assert.deepEqual(L.split(['n=%d', 5]), { message: 'n=5' });
  assert.deepEqual(L.split(['%s ist da', 'Anna']), { message: 'Anna ist da' });
  assert.deepEqual(L.split(['Zeile1\nZeile2\r\nZeile3']), { message: 'Zeile1 ⏎ Zeile2 ⏎ Zeile3' });
  assert.deepEqual(L.split(['x', [1, 2]]), { message: 'x [1,2]' }, 'an array is no context');
  assert.deepEqual(L.split([5, 'x']), { message: '5 x' });
  assert.deepEqual(L.split([undefined]), { message: 'undefined' });
  /** @type {Record<string, unknown>} */
  const circle = {};
  circle.self = circle;
  assert.deepEqual(L.split([circle]), { message: '[object Object]' });
  const failed = L.split(['fehlgeschlagen', new Error('boom')]);
  assert.equal(failed.message, 'fehlgeschlagen boom');
  assert.equal(failed.context?.error.message, 'boom');
  const solo = L.split([new Error('allein'), { job: 3 }]);
  assert.equal(solo.message, 'allein');
  assert.deepEqual([solo.context?.job, solo.context?.error.name], [3, 'Error']);
  assert.equal(L.split(['a'.repeat(5000)]).message.length, 4000);
  assert.equal(L.split([{ big: 'x'.repeat(5000) }]).message.length, 4000);
});

test("requestId: a client's id only when it is clean", () => {
  assert.equal(L.requestId('abc-1.2:3_X'), 'abc-1.2:3_X');
  for (const raw of ['a b', 'x\nfake', '', 'z'.repeat(65), 123, null])
    assert.match(L.requestId(raw), /^[0-9a-z]{4}$/, JSON.stringify(raw));
  assert.notEqual(L.requestId(null), L.requestId(null), 'each generated id is new');
});
