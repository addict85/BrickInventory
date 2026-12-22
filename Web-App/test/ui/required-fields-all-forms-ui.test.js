/**
 * Every form with required fields, found in the running app rather than listed: submitted empty, nothing is
 * sent, each empty required field carries its message (aria-invalid, aria-describedby to a visible text) and
 * the focus stands on the first. Leaving a field the user emptied reports it without taking the focus.
 * Real bundle in jsdom, signed in (every tab, view and capture dialog) and signed out (every login panel).
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   D  the focusout listener removed → red: “leaving an emptied field reports it”
 * Counter-checks (planned, verify in test phase):
 *   A  in form.js the window click listener removed → red: “signed in: every form checks before sending”
 *      (the capture forms send, the fields stay unmarked)
 *   B  requiredFilled() focuses the last missing field instead of the first → red: the same test
 *      (“focus on the first”)
 *   C  in fieldError() the aria-describedby update removed → red: both tests (“not described”)
 *   E  aria-required removed from #share-email → red: “the known forms are all found” (shares missing)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, view, waitFor, tick } = require('../helpers/ui');

const REQUIRED = 'input[required], select[required], textarea[required], [aria-required="true"]';
const TABS = ['gallery', 'parts', 'minifigs', 'partslist', 'finance', 'wanted', 'catalog', 'monitor', 'settings'];
const VIEWS = [
  'profile',
  'vouchers',
  'alerts',
  'locations',
  'household',
  'data',
  'app',
  'shares',
  'trash',
  'comparison',
];

/** Forms and form-less blocks (data-form) that hold a required field.
 * @param {import('../helpers/ui').UiDocument} d */
const scopes = d => [...d.querySelectorAll('form, [data-form]')].filter(s => s.querySelector(REQUIRED));

/** The button that submits the scope. @param {Element} scope */
function submitOf(scope) {
  if (scope.matches('[data-form]')) return scope.querySelector('[data-checks-required]');
  return [...scope.querySelectorAll('button, input[type="submit"]')].find(
    b => /** @type {HTMLButtonElement} */ (b).type === 'submit',
  );
}

/** Makes the scope reachable as if its panel were open: hidden ancestors shown. @param {Element} scope */
function reveal(scope) {
  for (let e = scope.closest('[hidden]'); e; e = e.closest('[hidden]')) e.removeAttribute('hidden');
}

/** With mail delivery the share form is enabled; without it the whole form is disabled and checks nothing. */
const MAIL_READY = { '/v2/shares': { success: true, shares: /** @type {unknown[]} */ ([]), mail_ready: true } };

/** @param {import('../helpers/ui').UiDocument} d @param {string} id */
function atField(d, id) {
  const f = d.getElementById(id);
  const msg = d.getElementById(`${id}-error`);
  assert.equal(f.getAttribute('aria-invalid'), 'true', `${id} not aria-invalid`);
  assert.ok((f.getAttribute('aria-describedby') || '').split(/\s+/).includes(`${id}-error`), `${id} not described`);
  assert.ok(msg && !msg.hidden && msg.textContent.trim(), `${id} without visible message`);
}

/** Submits every scope empty and checks the outcome; @returns the ids of the first field per scope.
 * @param {Awaited<ReturnType<typeof openUi>>} o */
async function submitAllEmpty(o) {
  const { d, calls } = o;
  /** @type {string[]} */
  const firsts = [];
  for (const scope of scopes(d)) {
    reveal(scope);
    const fields = /** @type {HTMLInputElement[]} */ ([...scope.querySelectorAll(REQUIRED)]).filter(
      f => f.id && !f.disabled && !f.closest('[hidden]'),
    );
    if (!fields.length) continue;
    for (const f of fields) f.value = '';
    const button = /** @type {HTMLElement | undefined} */ (submitOf(scope));
    assert.ok(button, `${fields[0].id}: form without a submit button`);
    const before = calls.filter(c => c.method !== 'GET').length;
    button.click();
    await tick(20);
    assert.equal(calls.filter(c => c.method !== 'GET').length, before, `${fields[0].id}: sent although empty`);
    for (const f of fields) atField(d, f.id);
    assert.equal(d.activeElement?.id, fields[0].id, `${fields[0].id}: focus on the first`);
    firsts.push(fields[0].id);
  }
  return firsts;
}

test('signed in: every form checks before sending', async () => {
  const o = await openUi(MAIL_READY);
  try {
    for (const tab of TABS) await switchTab(o.w, tab);
    for (const v of VIEWS) await view(o.w, v);
    await waitFor(() => o.d.getElementById('share-email') && o.d.getElementById('v-number'));
    await o.settle();
    const firsts = await submitAllEmpty(o);
    for (const id of [
      'add-num',
      'ap-num-inline',
      'af-num-inline',
      'mk-num',
      'alert-new-set',
      'share-email',
      'comparison-query',
      'v-number',
    ])
      assert.ok(firsts.includes(id), `the known forms are all found: ${id} missing in ${firsts.join(', ')}`);
  } finally {
    o.w.close();
  }
});

test('signed out: every login panel checks before sending', async () => {
  const o = await openUi({}, { loggedIn: false });
  try {
    await waitFor(() => typeof o.d.getElementById('btn-login')?.onclick === 'function');
    const firsts = await submitAllEmpty(o);
    for (const id of ['lu', 'reg-user'])
      assert.ok(firsts.includes(id), `the known forms are all found: ${id} missing in ${firsts.join(', ')}`);
  } finally {
    o.w.close();
  }
});

test('leaving an emptied field reports it, without taking the focus', async () => {
  const o = await openUi(MAIL_READY);
  try {
    await view(o.w, 'shares');
    assert.ok(await waitFor(() => o.d.getElementById('share-email')), 'share form');
    const f = o.d.getElementById('share-email');
    const next = o.d.getElementById('share-invitee');
    f.focus();
    f.value = 'a';
    f.dispatchEvent(new o.w.Event('input', { bubbles: true }));
    f.value = '';
    f.dispatchEvent(new o.w.Event('input', { bubbles: true }));
    next.focus();
    await tick(10);
    atField(o.d, 'share-email');
    assert.equal(o.d.activeElement, next, 'the focus stays where the user went');
    // A field merely passed by stays quiet.
    next.value = '';
    next.focus();
    f.focus();
    await tick(10);
    assert.equal(next.getAttribute('aria-invalid'), null);
  } finally {
    o.w.close();
  }
});
