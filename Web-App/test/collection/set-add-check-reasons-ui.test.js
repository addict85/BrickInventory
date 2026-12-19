/**
 * Adding a set the server cannot check: the hint names the reason the server gives — the
 * missing Rebrickable key, its rate limit or no connection — instead of always "nicht
 * erreichbar". Only an administrator gets the button that opens the key field; to everyone else
 * the server administration answers "Kein Zugriff". Real bundle in jsdom.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  UNCHECKED in set-add.js without rebrickable_key_missing → red: “missing key, admin”,
 *      “missing key, user” and “the button opens …” (the 503 got no hint at all)
 *   B  the key button shown for every account → red: “missing key, user”
 *   C  enterRbKeyFromAdd without closeCapture() → red: “the button opens the key field”
 *   D  throttled mapped to gallery.add.unreachable → red: “rate limit”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, SIGNED_IN } = require('../helpers/ui');

/** @param {number} status @param {string} code */
const answer = (status, code) => ({
  '/v2/catalog/sets/99999-1': { $status: status, success: false, code, error: code },
});
/** @param {boolean} isAdmin */
const asUser = isAdmin => ({
  '/v2/auth/me': {
    ...SIGNED_IN['/v2/auth/me'],
    user: { ...SIGNED_IN['/v2/auth/me'].user, is_admin: isAdmin },
  },
});

/** Opens the capture dialog, submits 99999 and hands the open page to `check`.
 * @param {Record<string, unknown>} answers
 * @param {(w: import('../helpers/ui').UiWindow, d: import('../helpers/ui').UiDocument) => unknown} check
 */
async function submit(answers, check) {
  const { w, d } = await openUi(answers);
  try {
    d.querySelector('button[data-click="openCapture"][data-arg="set"]').click();
    d.getElementById('add-num').value = '99999';
    d.getElementById('btn-add').click();
    assert.ok(await waitFor(() => !d.getElementById('add-unknown').hidden), 'no hint');
    assert.equal(d.getElementById('btn-add').textContent.trim(), 'Trotzdem anlegen');
    await check(w, d);
  } finally {
    w.close();
  }
}
const hint = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('add-unknown-text').textContent;
const keyButton = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('add-unknown-key');

test('missing key, admin: the hint says so and offers the key field', () =>
  submit({ ...answer(503, 'rebrickable_key_missing'), ...asUser(true) }, (_w, d) => {
    assert.match(hint(d), /keinen Rebrickable-Schlüssel/);
    assert.equal(keyButton(d).hidden, false);
    assert.equal(keyButton(d).textContent.trim(), 'Schlüssel eintragen');
  }));

test('missing key, user: the same hint without the button', () =>
  submit({ ...answer(503, 'rebrickable_key_missing'), ...asUser(false) }, (_w, d) => {
    assert.match(hint(d), /keinen Rebrickable-Schlüssel/);
    assert.equal(keyButton(d).hidden, true);
  }));

test('the button opens the key field', () =>
  submit({ ...answer(503, 'rebrickable_key_missing'), ...asUser(true) }, async (w, d) => {
    keyButton(d).click();
    assert.ok(
      await waitFor(() => !d.getElementById('add-set-modal').classList.contains('open')),
      'capture dialog still open',
    );
    assert.ok(await waitFor(() => /rebrickable/.test(w.location.hash)), `address: ${w.location.hash}`);
  }));

test('rate limit: wait a few minutes', () =>
  submit({ ...answer(503, 'rebrickable_throttled'), ...asUser(true) }, (_w, d) => {
    assert.match(hint(d), /bremst gerade die Abfragen/);
    assert.equal(keyButton(d).hidden, true);
  }));

test('no connection: Rebrickable unreachable, no key button', () =>
  submit({ ...answer(502, 'rebrickable_unreachable'), ...asUser(true) }, (_w, d) => {
    assert.match(hint(d), /weil Rebrickable nicht erreichbar ist/);
    assert.equal(keyButton(d).hidden, true);
  }));
