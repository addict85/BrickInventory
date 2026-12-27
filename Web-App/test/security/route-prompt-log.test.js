/**
 * A rejection that only asks for the next step (code, password, device lock, PDF grant) is logged as a
 * note, not a warning: every sign-in with a second factor and every voucher release starts with one.
 * A real rejection (wrong code, no right) stays a warning.
 *
 * Counter-check (measured 10.12.2026): the `PROMPTS.has(e?.code)` branch in httpResponse.ts deleted →
 * red: “a prompt is a note” (warn instead of info).
 * Counter-check B: the `missed` branch deleted → red: “a value only the database refused …”
 * (one line without a stack).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAndRequire } = require('../helpers/sources');

const load = buildAndRequire();
const { handleRouteError } = load('src/http/httpResponse.js');
const { installLog } = load('src/infra/log.js');
const { DomainError } = load('src/infra/errorTexts.js');

/** @param {unknown} error */
function answer(error) {
  const rows = { info: /** @type {unknown[]} */ ([]), warn: /** @type {unknown[]} */ ([]) };
  const back = installLog({
    out: (/** @type {unknown} */ row) => rows.info.push(row),
    err: (/** @type {unknown} */ row) => rows.warn.push(row),
    now: () => 0,
  });
  const res = { headersSent: false, status: () => res, json: () => res };
  try {
    handleRouteError(res, error, undefined, { method: 'POST', originalUrl: '/api/v2/auth/login' });
  } finally {
    back();
  }
  return rows;
}

test('a prompt is a note, a real rejection a warning', () => {
  for (const code of [
    'second_factor_required',
    'current_password_required',
    'step_approval_required',
    'pdf_grant_required',
  ]) {
    const r = answer(new DomainError('not_signed_in', code));
    assert.equal(r.warn.length, 0, `${code}: ${r.warn.join()}`);
    assert.match(r.info.join(), /route-prompt.*auth\/login/, code);
  }
  for (const code of ['credentials_or_code_invalid', 'admins_only']) {
    const r = answer(new DomainError('not_signed_in', code));
    assert.match(r.warn.join(), /route-warning/, code);
  }
});

test('a value only the database refused is logged with its stack, without the row', () => {
  const error = Object.assign(new Error('invalid input syntax for type integer: "1\n[fake] line"'), {
    code: '22P02',
    table: 'sets',
    detail: 'Failing row contains (geheim)',
  });
  const said = answer(error).warn.join();
  assert.match(said, /route-contract-gap.*auth\/login 400: 22P02 \(sets\)/);
  assert.match(said, /(⏎|\n)\s+at .*route-prompt-log/, 'the stack names the place');
  assert.doesNotMatch(said, /^\[fake\]/m, 'the input cannot start a log line');
  assert.doesNotMatch(said, /geheim/);
  // An already existing row is an everyday race: one line.
  assert.match(answer(Object.assign(new Error('duplicate key'), { code: '23505' })).warn.join(), /route-warning/);
});
