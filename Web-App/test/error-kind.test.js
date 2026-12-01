/**
 * Services throw a domain error kind, not an HTTP status; which status
 * belongs to it is only in src/http/errorKind.ts. What is checked is the response
 * the routes' error path (handleRouteError) makes of it.
 *
 * Counter-checks (measured 09.11.2026, each alone):
 *   A  in STATUS_THE_KIND `conflict: 400` → red: “every kind yields its status”
 *      (conflict 400 instead of 409)
 *   B  in handleRouteError again `typeof e.status === 'number' ? e.status : 500`
 *      instead of statusOf(e) → red: “every kind yields its status” (all 500)
 *   C  `import { statusOf } from '../http/fehlerArt'` in src/sets/service.ts →
 *      red: “only src/http maps kinds to status …”
 *   D  in src/infra/money.ts a status number 400 appended to fachfehler() → red:
 *      the same check, list `status`
 *   E  (15.11.2026) in sendError `res.status(500)` instead of STATUS_THE_KIND[art] → red:
 *      “every kind yields its status” (sendError invalid: 500 instead of 400)
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const _req = require('./helpers/sources').buildAndRequire();
const { handleRouteError, sendError } = _req('src/http/httpResponse.js');
const { STATUS_THE_KIND } = _req('src/http/errorKind.js');
const { failDomain, asDuplicate } = _req('src/infra/errorTexts.js');

/** What handleRouteError writes to a response. */
function response(e) {
  let status = 0,
    body = null;
  const res = {
    headersSent: false,
    status(c) {
      status = c;
      return {
        json(b) {
          body = b;
        },
      };
    },
  };
  const warn = console.warn,
    err = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    handleRouteError(res, e, undefined, { headers: {} });
  } finally {
    console.warn = warn;
    console.error = err;
  }
  return { status, code: body?.code };
}
const thrown = fn => {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('nothing thrown');
};

test('every kind yields its status', () => {
  const expected = {
    invalid: 400,
    not_signed_in: 401,
    forbidden: 403,
    not_found: 404,
    conflict: 409,
    too_large: 413,
    unsupported_type: 415,
    request_timeout: 408,
    gone: 410,
    unprocessable: 422,
    too_many: 429,
    storage_full: 507,
    internal: 500,
    upstream: 502,
    unavailable: 503,
    upstream_timeout: 504,
    misdirected: 421,
    upgrade_required: 426,
  };
  assert.deepEqual(Object.keys(STATUS_THE_KIND).sort(), Object.keys(expected).sort());
  for (const [kind, status] of Object.entries(expected)) {
    assert.deepEqual(
      response(thrown(() => failDomain(kind, 'set_not_found'))),
      { status, code: 'set_not_found' },
      kind,
    );
    // Whoever answers themselves (guards, HTTP sides) names the kind; the same table chooses the status.
    let sent = 0;
    const res = {
      status: c => {
        sent = c;
        return { json: () => {} };
      },
    };
    sendError({ headers: {} }, res, kind, 'set_not_found');
    assert.equal(sent, status, `sendError ${kind}`);
  }
});

test('a duplicate from the database becomes a conflict', () => {
  const e = thrown(() => asDuplicate('username_taken')({ code: '23505' }));
  assert.equal(e.kind, 'conflict');
  assert.deepEqual(response(e), { status: 409, code: 'username_taken' });
  // A foreign error with its own status (body parser) keeps it.
  assert.equal(response(Object.assign(new Error('x'), { status: 413, type: 'entity.too.large' })).status, 413);
});
