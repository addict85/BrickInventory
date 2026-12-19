/**
 * What a route error turns into (src/http/httpResponse.ts): status and code for domain errors,
 * database and upload errors, the substitute codes without a known code, internals only outside
 * operation, and a file stream that fails before or after the headers.
 *
 * Counter-checks (19.12.2026, each alone, then reverted):
 *   A  handleRouteError() writes after headersSent → red “errors without a known code …” (second write)
 *   B  the 413 substitute dropped → red “errors without a known code …” (request_invalid)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { PassThrough } = require('node:stream');

require('../helpers/sources').buildAndRequire();
const dist = (/** @type {string} */ rel) => require(path.join(__dirname, '..', '..', 'dist', rel));
const h = dist('src/http/httpResponse.js');
const { DomainError } = dist('src/infra/errorTexts.js');

/** An Express-like response that records status and body. */
function response(sent = false) {
  const r = {
    headersSent: sent,
    /** @type {number | null} */ code: null,
    /** @type {any} */ body: null,
    status(/** @type {number} */ c) {
      r.code = c;
      return r;
    },
    json(/** @type {any} */ b) {
      r.body = b;
      return r;
    },
  };
  return r;
}
const req = (/** @type {Record<string, any>} */ o = {}) => ({
  method: 'POST',
  originalUrl: '/api/v2/x?token=secret',
  headers: {},
  ...o,
});

test('domain, database, parse and upload errors get their status and code', () => {
  /** @type {[unknown, number, string][]} */
  const cases = [
    [new DomainError('conflict', 'already_exists', undefined, { existing_id: 7 }), 409, 'already_exists'],
    [{ code: '23505' }, 409, 'already_exists'],
    [{ code: '23503' }, 409, 'reference_missing'],
    [{ code: '22P02' }, 400, 'value_invalid'],
    [{ type: 'entity.parse.failed' }, 400, 'request_json_invalid'],
    [{ type: 'entity.too.large' }, 413, 'request_too_large'],
    [{ type: 'request.aborted' }, 400, 'request_unreadable'],
    [{ name: 'MulterError', code: 'LIMIT_FILE_SIZE' }, 413, 'file_too_large'],
    [{ name: 'MulterError', code: 'LIMIT_UNEXPECTED_FILE' }, 400, 'upload_invalid'],
  ];
  for (const [error, status, code] of cases) {
    const res = response();
    h.handleRouteError(res, error, undefined, req());
    assert.deepEqual([res.code, res.body.code, res.body.success], [status, code, false], code);
  }
  const res = response();
  h.handleRouteError(
    res,
    new DomainError('conflict', 'already_exists', undefined, { existing_id: 7 }),
    undefined,
    req(),
  );
  assert.equal(res.body.existing_id, 7);
});

test('errors without a known code get a substitute by status; a sent response is left alone', () => {
  for (const [status, code] of [
    [404, 'not_found'],
    [413, 'request_too_large'],
    [422, 'request_invalid'],
  ]) {
    const res = response();
    h.handleRouteError(res, new Error('raw'), status, { url: '/x' });
    assert.deepEqual([res.code, res.body.code], [status, code]);
  }
  const sent = response(true);
  h.handleRouteError(sent, new Error('late'), 500, undefined);
  assert.deepEqual([sent.code, sent.body], [null, null]);
  const prompt = response();
  h.handleRouteError(
    prompt,
    Object.assign(new Error('2fa'), { code: 'second_factor_required', status: 403 }),
    403,
    req(),
  );
  assert.equal(prompt.body.code, 'second_factor_required');
});

test('internals only outside operation', () => {
  const dev = response();
  h.errorResponse({ operation: false })(new Error('pool exhausted'), req(), dev, () => {});
  assert.deepEqual([dev.code, dev.body.code, dev.body.error], [500, 'internal_error', 'pool exhausted']);
  const prod = response();
  h.errorResponse({ operation: true })(new Error('pool exhausted'), req(), prod, () => {});
  assert.notEqual(prod.body.error, 'pool exhausted');
  const unknown = response();
  h.unknownApiPath(req(), unknown);
  assert.deepEqual([unknown.code, unknown.body.code], [404, 'not_found']);
});

test('path parameters: a wildcard joins its segments, empty ones drop out', () => {
  assert.equal(h.pathParam({ params: { p: ['a', 'b'] } }, 'p'), 'a/b');
  assert.equal(h.pathParam({ params: {} }, 'p'), '');
  assert.deepEqual(h.pathSegments({ params: { p: ['a', '', 'b'] } }, 'p'), ['a', 'b']);
  assert.deepEqual(h.pathSegments({ params: { p: 'c' } }, 'p'), ['c']);
  assert.deepEqual(h.pathSegments({ params: {} }, 'p'), []);
});

test('a file that cannot be read answers 404, or ends a response already under way', async () => {
  const express = response();
  const s1 = h.streamFileToResponse(Object.assign(new PassThrough(), express), '/does/not/exist', undefined, req());
  await new Promise(r => s1.on('close', r));
  assert.deepEqual([express.code, express.body?.code], [404, 'file_not_available']);
  const raw = Object.assign(new PassThrough(), { headersSent: false, statusCode: 200 });
  const s2 = h.streamFileToResponse(raw, '/does/not/exist');
  await new Promise(r => s2.on('close', r));
  assert.equal(raw.statusCode, 404);
  const late = Object.assign(new PassThrough(), { headersSent: true, statusCode: 200 });
  let ended = false;
  late.on('finish', () => {
    ended = true;
  });
  const s3 = h.streamFileToResponse(late, '/does/not/exist');
  await new Promise(r => s3.on('close', r));
  await new Promise(r => setImmediate(r));
  assert.deepEqual([late.statusCode, ended], [200, true]);
  let done = false;
  const ok = new PassThrough();
  ok.resume();
  const s4 = h.streamFileToResponse(ok, __filename, () => {
    done = true;
  });
  await new Promise(r => s4.on('close', r));
  assert.equal(done, true);
});
