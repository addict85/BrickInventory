/**
 * The setup wizard of a fresh installation (views/setup/setup.js) in jsdom: it opens for an
 * administrator over an empty collection, saves the currency on "next", checks a source only once
 * something is filled in or saved, marks a rejected key at its fields, and "finish" completes it.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  in setupNext() the currency step no longer awaits saveCurrencyStep() → red: “next saves the
 *      currency for the account and new accounts” (no POST with default_currency)
 *   B  in setupSource() the early return for empty fields removed → red: “an empty key is named at its
 *      field, the server is not asked” (a test-source request goes out)
 *   C  sourceTestFailed() marks no fields for source_rejected → red: “a rejected key marks every
 *      field of the source”
 *   D  in checkSetup() the guard for a populated collection removed → red: “a populated collection
 *      keeps the wizard closed”
 *   E  setupPassword() without the mismatch check → red: “the start password: different repeat
 *      named, the right one changes it and moves on” (change-password sent)
 * Counter-check (each alone, bundle rebuilt):
 *   F  wiz-bl-cs back to type="text" without the toggle in views/setup/setup.html → red: “keys and
 *      secrets are hidden until shown”
 * Counter-checks (each alone, bundle rebuilt):
 *   G  stepDone() returns true for a source step → red: “next saves and checks a typed key …” (nothing stored)
 *   H  sourceStepDone() without the comparison with `checked` → red: the same test (a failing check holds the
 *      wizard for good)
 *   I  saveCurrencyStep() without the comparison with savedCurrency → red: “next with the currency already …”
 *   (02.01.2027) render() writing the step number without its title → red: “next saves the currency …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

const OPEN = (o = {}) => ({
  success: true,
  open: true,
  change_password: false,
  sources: { rebrickable: false, bricklink: false, brickset: false },
  ...o,
});

/** @param {Document} d */
const step = d => /** @type {HTMLElement | null} */ (d.querySelector('#setup-modal .wiz-step.active'))?.dataset.step;

/** @param {object} answers */
async function wizard(answers) {
  const o = await openUi({ '/v2/settings/setup': OPEN(), '/v2/settings': { success: true }, ...answers });
  assert.ok(
    await waitFor(() => o.d.getElementById('setup-modal')?.classList.contains('open')),
    'the wizard opens on its own',
  );
  return o;
}

/** @param {Document} d @param {string} action @param {string} [arg] */
const click = (d, action, arg) =>
  /** @type {HTMLElement} */ (
    d.querySelector(`#setup-modal [data-click="${action}"]${arg ? `[data-arg="${arg}"]` : ''}`)
  ).click();

test('next saves the currency for the account and new accounts', async () => {
  const { w, d, calls } = await wizard({
    '/v2/settings/raw': { success: true, settings: { currency: 'EUR', default_currency: 'EUR', language: 'de' } },
  });
  try {
    assert.equal(step(d), 'currency');
    assert.equal(d.getElementById('wiz-steps').textContent, 'Schritt 1 von 5: Währung');
    assert.equal(d.getElementById('wiz-back').hidden, true, 'no way back from the first step');
    d.getElementById('wiz-currency').value = 'CHF';
    click(d, 'setupNext');
    assert.ok(await waitFor(() => step(d) === 'rebrickable'), 'on to Rebrickable');
    // The focus stays on "next": the status line is what a screen reader hears of the step (WCAG 4.1.3).
    const line = d.getElementById('wiz-steps');
    assert.deepEqual([line.getAttribute('role'), line.textContent], ['status', 'Schritt 2 von 5: Rebrickable']);
    const saved = calls.find(c => c.method === 'POST' && c.url.endsWith('/v2/settings'));
    assert.ok(saved);
    assert.deepEqual(JSON.parse(saved.body), { currency: 'CHF', default_currency: 'CHF' });
    click(d, 'setupBack');
    assert.equal(step(d), 'currency', 'back works');
    click(d, 'setupNext');
    assert.ok(await waitFor(() => step(d) === 'rebrickable'));
    assert.equal(calls.filter(c => c.method === 'POST' && c.url.endsWith('/v2/settings')).length, 1, 'saved once');
  } finally {
    w.close();
  }
});

test('next with the currency already in place saves nothing and asks for no proof', async () => {
  const { w, d, calls } = await wizard({
    '/v2/settings/raw': { success: true, settings: { currency: 'EUR', default_currency: 'EUR', language: 'de' } },
  });
  try {
    click(d, 'setupNext');
    assert.ok(await waitFor(() => step(d) === 'rebrickable'), 'on to Rebrickable');
    assert.ok(!calls.some(c => c.method === 'POST' && c.url.endsWith('/v2/settings')), 'the same value is sent again');
  } finally {
    w.close();
  }
});

test('an empty key is named at its field, the server is not asked', async () => {
  const { w, d, calls } = await wizard({ '/v2/settings/test-source': { success: true } });
  try {
    click(d, 'setupNext');
    await waitFor(() => step(d) === 'rebrickable');
    click(d, 'setupSource', 'rebrickable');
    const box = d.getElementById('wiz-error-rebrickable');
    assert.ok(await waitFor(() => box.hidden === false), 'message shown');
    assert.equal(box.textContent, 'Bitte zuerst den Schlüssel eintragen.');
    assert.equal(d.getElementById('wiz-rb').getAttribute('aria-invalid'), 'true');
    assert.ok(!calls.some(c => c.url.includes('/test-source')), 'no check without a key');

    d.getElementById('wiz-rb').value = ' rb-key ';
    click(d, 'setupSource', 'rebrickable');
    assert.ok(
      await waitFor(() => d.getElementById('wiz-status-rebrickable').classList.contains('ok')),
      'checkmark after a good check',
    );
    const saved = calls.filter(c => c.method === 'POST' && c.url.endsWith('/v2/settings')).at(-1);
    assert.ok(saved);
    assert.deepEqual(JSON.parse(saved.body), { rebrickable_api_key: 'rb-key' });
    assert.equal(box.hidden, true, 'the message went');
  } finally {
    w.close();
  }
});

test('a rejected key marks every field of the source', async () => {
  const { w, d } = await wizard({
    '/v2/settings/test-source': {
      $status: 400,
      success: false,
      code: 'source_rejected',
      error: 'BrickLink lehnt den Zugang ab',
      details: 'HTTP 401 Unauthorized',
    },
  });
  try {
    click(d, 'setupNext');
    await waitFor(() => step(d) === 'rebrickable');
    click(d, 'setupNext');
    assert.ok(await waitFor(() => step(d) === 'bricklink'));
    for (const id of ['wiz-bl-ck', 'wiz-bl-cs']) d.getElementById(id).value = 'x';
    click(d, 'setupSource', 'bricklink');
    const box = d.getElementById('wiz-error-bricklink');
    assert.ok(await waitFor(() => box.textContent.includes('Bitte alle markierten Felder')), 'all four needed');
    for (const id of ['wiz-bl-tv', 'wiz-bl-ts']) {
      assert.equal(d.getElementById(id).getAttribute('aria-invalid'), 'true', id);
      d.getElementById(id).value = 'y';
    }
    click(d, 'setupSource', 'bricklink');
    assert.ok(await waitFor(() => box.textContent.startsWith('BrickLink lehnt den Zugang ab')), box.textContent);
    assert.equal(box.querySelector('details code')?.textContent, 'HTTP 401 Unauthorized', 'raw reason below');
    for (const id of ['wiz-bl-ck', 'wiz-bl-cs', 'wiz-bl-tv', 'wiz-bl-ts'])
      assert.equal(d.getElementById(id).getAttribute('aria-invalid'), 'true', id);
    assert.ok(d.getElementById('wiz-status-bricklink').classList.contains('missing'), 'cross at the source');
  } finally {
    w.close();
  }
});

test('later closes and leaves the key banner, finish completes the setup', async () => {
  const later = await wizard({ '/v2/settings/raw': { success: true, settings: { currency: 'EUR', language: 'de' } } });
  try {
    later.d.getElementById('wiz-later').click();
    assert.equal(later.d.getElementById('setup-modal').classList.contains('open'), false);
    assert.ok(await later.waitFor(() => later.d.getElementById('rb-hint').hidden === false), 'banner for the key');
  } finally {
    later.w.close();
  }
  const { w, d, calls } = await wizard({ '/v2/settings/setup/complete': { success: true } });
  try {
    for (const next of ['rebrickable', 'bricklink', 'brickset', 'first-set']) {
      click(d, 'setupNext');
      assert.ok(await waitFor(() => step(d) === next), next);
    }
    assert.equal(d.getElementById('wiz-next').textContent, 'Fertig');
    assert.equal(d.getElementById('wiz-later').hidden, true, 'no "later" on the last step');
    click(d, 'setupTarget', 'catalog');
    assert.ok(await waitFor(() => calls.some(c => c.url.endsWith('/v2/settings/setup/complete'))), 'completed');
    assert.equal(d.getElementById('setup-modal').classList.contains('open'), false);
    assert.ok(d.getElementById('tab-catalog').classList.contains('active'), 'the catalog opens for the first set');
  } finally {
    w.close();
  }
});

test('next saves and checks a typed key instead of dropping it, and a failing check holds it only once', async () => {
  let refuse = true;
  const { w, d, calls } = await wizard({
    '/v2/settings/test-source': () =>
      refuse
        ? { $status: 502, success: false, code: 'source_unreachable', error: 'Rebrickable antwortet nicht' }
        : { success: true },
  });
  const stored = () =>
    calls.filter(c => c.method === 'POST' && c.url.endsWith('/v2/settings')).map(c => JSON.parse(c.body));
  const checks = () => calls.filter(c => c.url.includes('/test-source')).length;
  try {
    click(d, 'setupNext');
    await waitFor(() => step(d) === 'rebrickable');
    d.getElementById('wiz-rb').value = 'rb-key';
    click(d, 'setupNext');
    const box = d.getElementById('wiz-error-rebrickable');
    assert.ok(await waitFor(() => box.textContent.includes('Nochmals «Weiter»')), 'the failed check is named');
    assert.deepEqual(stored().at(-1), { rebrickable_api_key: 'rb-key' }, 'the key is stored');
    assert.ok(await waitFor(() => !d.getElementById('wiz-next').disabled), 'the button is free again');
    assert.equal(step(d), 'rebrickable', 'the wizard waits');
    click(d, 'setupNext');
    assert.ok(await waitFor(() => step(d) === 'bricklink'), 'the same key again goes on');
    assert.equal(checks(), 1, 'the same key is not checked twice');

    d.getElementById('wiz-bl-ck').value = 'only one of four';
    click(d, 'setupNext');
    assert.ok(await waitFor(() => d.getElementById('wiz-error-bricklink').hidden === false), 'the rest is asked for');
    assert.ok(await waitFor(() => !d.getElementById('wiz-next').disabled), 'the button is free again');
    assert.equal(step(d), 'bricklink', 'a half-filled access is not skipped');
    d.getElementById('wiz-bl-ck').value = '';
    click(d, 'setupNext');
    assert.ok(await waitFor(() => step(d) === 'brickset'), 'empty fields may be skipped');

    refuse = false;
    d.getElementById('wiz-bs').value = 'bs-key';
    click(d, 'setupNext');
    assert.ok(await waitFor(() => step(d) === 'first-set'), 'a good key goes on at once');
    assert.deepEqual(stored().at(-1), { brickset_api_key: 'bs-key' });
  } finally {
    w.close();
  }
});

test('a populated collection keeps the wizard closed', async () => {
  const { w, d, calls, settle } = await openUi({
    '/v2/settings/setup': OPEN(),
    '/v2/stats': {
      success: true,
      stats: {
        total_sets: 3,
        total_quantity: 3,
        total_pieces: 0,
        total_parts: 0,
        total_minifigs: 0,
        total_instructions: 0,
        currency: 'EUR',
        default_condition: 'N',
        user_default_condition: null,
      },
    },
  });
  try {
    await waitFor(() => calls.some(c => c.url.endsWith('/v2/settings/setup')));
    await settle();
    assert.equal(d.getElementById('setup-modal').classList.contains('open'), false);
  } finally {
    w.close();
  }
});

test('the start password: different repeat named, the right one changes it and moves on', async () => {
  const { w, d, calls } = await wizard({
    '/v2/settings/setup': OPEN({ change_password: true }),
    '/v2/auth/change-password': { success: true },
  });
  try {
    assert.equal(step(d), 'password');
    assert.equal(d.getElementById('wiz-steps').textContent, 'Schritt 1 von 6');
    d.getElementById('wiz-pw-new').value = 'Lang-genug-2026!';
    d.getElementById('wiz-pw-repeat').value = 'Lang-genug-2027!';
    d.getElementById('wiz-pw-set').click();
    assert.ok(await waitFor(() => d.getElementById('wiz-pw-error').hidden === false), 'mismatch named');
    assert.equal(d.getElementById('wiz-pw-repeat').getAttribute('aria-invalid'), 'true');
    assert.ok(!calls.some(c => c.url.includes('change-password')), 'nothing sent');
    d.getElementById('wiz-pw-repeat').value = 'Lang-genug-2026!';
    d.getElementById('wiz-pw-set').click();
    assert.ok(await waitFor(() => step(d) === 'currency'), 'on to the currency');
    const sent = calls.find(c => c.url.includes('change-password'));
    assert.ok(sent);
    assert.equal(JSON.parse(sent.body).newPassword, 'Lang-genug-2026!');
    assert.equal(d.getElementById('wiz-pw-new').value, '', 'fields emptied');
  } finally {
    w.close();
  }
});

test('keys and secrets are hidden until shown', async () => {
  const { w, d } = await wizard({});
  try {
    for (const id of ['wiz-rb', 'wiz-bl-cs', 'wiz-bl-ts', 'wiz-bs']) {
      const field = d.getElementById(id);
      assert.equal(field.type, 'password', id);
      const toggle = d.querySelector(`[data-click="toggleSecret"][data-arg="${id}"]`);
      toggle.click();
      assert.equal(field.type, 'text', `${id} shown`);
      assert.equal(toggle.getAttribute('aria-pressed'), 'true');
    }
  } finally {
    w.close();
  }
});
