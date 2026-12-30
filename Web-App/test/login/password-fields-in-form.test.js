/**
 * Password fields belong in a <form> — and submitting must load nothing.
 *
 * ── Counter-checks (carried out) ──────────────────────────────────────────────
 *
 *   a) preventDefault() removed from the submit listener in js/generic/actions.js → case 2 red.
 *   b) (20.12.2026) btn-login back to type="button" → case 3 red (Enter would no longer click it
 *      natively); the `ev.submitter` check dropped in actions.js → case 2 red (pressed twice).
 *   c) (12.12.2026) the <form> around the wizard's password fields in views/setup/setup.html replaced
 *      by a <div> → case 1 red (the part templates count as part of the page).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { pageWithViews } = require('../helpers/page');

const ROOT = path.join(__dirname, '..', '..');
/** Templates the parts mount into the page's placeholders (views/<part>/markup.js). */
const PART_TEMPLATES = {
  'tab-settings': 'admin/settings.html',
  'tab-monitor': 'admin/monitor.html',
  'pw-modal': 'admin/password.html',
  'setup-status-modal': 'setup/setup-status.html',
  'setup-modal': 'setup/setup.html',
  'tab-vouchers': 'vouchers/vouchers.html',
};
/** The page as an administrator ends up with it: index.html with every view's and part's template in place. */
const HTML = (() => {
  const d = new JSDOM(pageWithViews()).window.document;
  for (const [id, file] of Object.entries(PART_TEMPLATES)) {
    const slot = d.getElementById(id);
    assert.ok(slot, `placeholder #${id} is on the page`);
    slot.innerHTML = fs.readFileSync(path.join(ROOT, 'views', file), 'utf8');
  }
  return d.documentElement.outerHTML;
})();
const { moduleWindow } = require('../helpers/bundle');

/** The real index.html with the dispatcher of js/generic/actions.js. */
function stage() {
  const w = moduleWindow({ actions: 'generic/actions.js' }, { html: HTML, fetch: () => ({ success: true }) });
  w.console.warn = () => {};
  return { window: w };
}

test('every password field of a HUMAN lies in a form', () => {
  const d = new JSDOM(HTML).window.document;
  const fields = [...d.querySelectorAll('input[type=password]')];
  assert.ok(fields.length >= 13, `Only ${fields.length} password fields found — is the path right?`);

  const without = fields
    .filter(i => !i.closest('form'))
    .map(i => i.id)
    .sort();
  assert.deepEqual(
    without,
    [
      'bl-cs',
      'bl-ts',
      'bo-key',
      'bs-key',
      'rb-key',
      'smtp-pass',
      'v-pin',
      'wiz-bl-cs',
      'wiz-bl-ts',
      'wiz-bs',
      'wiz-rb',
    ],
    'These password fields are in no form: ' +
      without.join(', ') +
      '\nAllowed are exactly the interface secrets (BrickLink, Brick Owl, Rebrickable, Brickset, SMTP; in the settings ' +
      "and in the setup wizard) and a voucher's PIN, which no password manager should offer to keep — " +
      'see the head of this file. If a field of a HUMAN is listed here, the ' +
      'password manager no longer offers to save there.',
  );

  // And the opposite direction: the interface secrets must not have an `autocomplete` either
  // that marks them as login data after all.
  for (const id of without) {
    const ac = d.getElementById(id).getAttribute('autocomplete');
    assert.equal(
      ac,
      'off',
      `${id} carries autocomplete="${ac}" instead of "off" — then the form is not ` +
        'the reason why the password manager stays silent, and the decision above is shaky',
    );
  }
});

test('submitting does NOT reload the page and presses the button exactly once', () => {
  const dom = stage();
  const d = dom.window.document;
  const forms = [...d.querySelectorAll('form[data-submit]')];
  assert.ok(forms.length >= 6, `Only ${forms.length} forms with data-submit — expected at least six`);

  for (const f of forms) {
    const id = f.getAttribute('data-submit');
    const button = d.getElementById(id);
    assert.ok(button, `data-submit="${id}" points to no button`);
    assert.ok(f.contains(button), `The button ${id} is not inside its form at all`);

    let pressed = 0;
    /** @type {Event[]} */
    const submits = [];
    button.addEventListener('click', () => {
      pressed++;
    });
    f.addEventListener('submit', (/** @type {Event} */ ev) => submits.push(ev));
    // The native path: the click (also the one Enter triggers) submits with the button as submitter.
    button.click();
    // requestSubmit() from code has no submitter; the listener presses the named button instead.
    f.requestSubmit();

    assert.equal(submits.length, 2, `${id}: the click did not submit its form`);
    for (const ev of submits)
      assert.equal(
        ev.defaultPrevented,
        true,
        `Submitting ${id} was NOT cancelled — the browser would reload the page ` +
          'and the logged-in state would be gone',
      );
    assert.equal(
      pressed,
      2,
      `The button ${id} was pressed ${pressed} times instead of once per submit. More means: ` +
        'the action runs twice; fewer: requestSubmit() does nothing.',
    );
  }
});

test("Enter goes to the named button: it is the form's default button", () => {
  // Enter in a field clicks the first submit button of its form (implicit submission). Every other
  // button in a form therefore needs type="button", and the named one type="submit".
  const d = new JSDOM(HTML).window.document;
  const wrong = [];
  for (const f of d.querySelectorAll('form')) {
    const named = f.getAttribute('data-submit');
    const submits = [...f.querySelectorAll('button')].filter(b => b.type === 'submit').map(b => b.id || '?');
    const expected = named ? [named] : [];
    if (submits.join() !== expected.join()) wrong.push(`${named ?? 'form'}: ${submits.join(', ') || 'none'}`);
  }
  assert.deepEqual(wrong, [], 'Forms whose submit buttons are not exactly the named one');
});
