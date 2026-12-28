/**
 * The rest of the administration's settings and its monitor figures (views/admin/server-admin.js) in
 * jsdom: mail delivery (test, save, registration), refused single values, the design, clearing the
 * whole cache, section links, checking a source, and the backup age, quotas and unbound app accesses
 * on the monitor. Someone without administration rights reads a sentence instead of empty fields.
 *
 * Counter-checks (19.12.2026, each alone, bundle rebuilt):
 *   A  in the smtp-test handler `d.mode === 'console'` swapped → red: “the mail test …”
 *   C  in registrationMailHint() `hint.hidden = !none` → `= true` → red: “registration says …”
 *   K  the `smtp-from-unusable` line dropped from loadSmtpSettings() → red: “an unusable stored sender …”
 *   L  saveThirdPartyLookup() without `box.checked = !want` → red: “a switch for a third-party lookup …”
 *
 * Counter-checks (19.12.2026, intended):
 *   B  saveSmtp() always answers “unchanged” → red: “a changed mail setting is saved first”
 *   D  saveRegEnabled() keeps the new state on a refusal → red: “registration says …”
 *   E  backupAge() without the `days >= 7` text → red: “the monitor names the backup age …”
 *   F  loadRequestBinding() ignores required_from → red: “the monitor names …”
 *   J  loadRequestBinding() leaving the row without device proof hidden → red: “the monitor names …”
 *   G  clearCache() uses the number text even when degraded → red: “clearing everything …”
 *   H  applyAccess() shows the grid to everyone → red: “without administration rights …”
 *   I  in checkSettingsSource() `d?.code ?` removed → red: “checking a source …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor, SIGNED_IN } = require('../helpers/ui');

const SMTP = {
  smtp_host: 'mail.example.org',
  smtp_port: '465',
  smtp_user: 'bim',
  smtp_pass: 'geheim',
  smtp_from: 'bim@example.org',
  smtp_secure: '1',
  registration_enabled: '1',
  smtp_insecure_tls: '0',
};
const RAW = { success: true, settings: { ...SIGNED_IN['/v2/settings/raw'].settings, ...SMTP } };
const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('toasts').textContent;
const posts = (/** @type {import('../helpers/ui').UiCall[]} */ calls, /** @type {string} */ path) =>
  calls.filter(c => c.method !== 'GET' && c.url.split('?')[0].endsWith(path)).map(c => JSON.parse(c.body || '{}'));

/** @param {object} answers */
async function settings(answers) {
  const o = await openUi({
    '/v2/settings/raw': RAW,
    '/v2/settings': { success: true },
    ...answers,
  });
  await switchTab(o.w, 'settings');
  assert.ok(await waitFor(() => o.d.getElementById('smtp-host')?.value === 'mail.example.org'), 'mail settings loaded');
  return o;
}

test('the mail test: unchanged values go straight to the test, each answer is shown', async () => {
  let answer = /** @type {object} */ ({ success: true, mode: 'console' });
  const o = await settings({ '/v2/settings/smtp-test': () => answer });
  try {
    const result = o.d.getElementById('smtp-test-result');
    o.d.getElementById('smtp-test-email').value = 'anna@example.org';
    o.d.getElementById('btn-test-smtp').click();
    assert.ok(await waitFor(() => /nicht konfiguriert/.test(result.textContent)), result.textContent);
    assert.equal(posts(o.calls, '/v2/settings').length, 0, 'nothing saved when unchanged');
    assert.deepEqual(posts(o.calls, '/v2/settings/smtp-test')[0], { to: 'anna@example.org' });
    answer = { success: true, mode: 'smtp', messageId: '<m1@example.org>' };
    o.d.getElementById('btn-test-smtp').click();
    assert.ok(await waitFor(() => result.textContent.includes('<m1@example.org>')), result.textContent);
    assert.equal(result.dataset.state, 'ok');
    answer = { $status: 502, success: false, error: 'Mailserver lehnt ab', code: 'smtp_failed' };
    o.d.getElementById('btn-test-smtp').click();
    assert.ok(await waitFor(() => result.textContent === 'Mailserver lehnt ab'), result.textContent);
    assert.equal(result.dataset.state, 'error');
  } finally {
    o.w.close();
  }
});

test('a changed mail setting is saved first; a refused save stops the test', async () => {
  let refuse = false;
  const o = await settings({
    '/v2/settings': () =>
      refuse ? { $status: 400, success: false, error: 'Port ungültig', code: 'invalid' } : { success: true },
    '/v2/settings/smtp-test': { success: true, mode: 'smtp' },
  });
  try {
    o.d.getElementById('smtp-port').value = '587';
    o.d.getElementById('btn-sav-smtp').click();
    assert.ok(await waitFor(() => posts(o.calls, '/v2/settings').length === 1));
    assert.equal(posts(o.calls, '/v2/settings')[0].smtp_port, '587');
    refuse = true;
    o.d.getElementById('smtp-port').value = '99999';
    o.d.getElementById('btn-sav-smtp').click();
    assert.ok(await waitFor(() => toasts(o.d).includes('Port ungültig')));
    o.d.getElementById('btn-test-smtp').click();
    assert.ok(await waitFor(() => posts(o.calls, '/v2/settings').length === 3));
    await new Promise(r => setTimeout(r, 50));
    assert.equal(posts(o.calls, '/v2/settings/smtp-test').length, 0, 'no test with unsaved values');
  } finally {
    o.w.close();
  }
});

test('an unusable stored sender is named next to its field until a save replaces it', async () => {
  const o = await settings({
    '/v2/settings/raw': {
      ...RAW,
      settings: { ...RAW.settings, smtp_from: 'BrickInventory', smtp_from_unusable: '1' },
    },
  });
  try {
    const hint = o.d.getElementById('smtp-from-unusable');
    assert.equal(hint.hidden, false);
    assert.match(hint.textContent, /geht keine Mail hinaus/);
    o.d.getElementById('smtp-from').value = 'bim@example.org';
    o.d.getElementById('btn-sav-smtp').click();
    assert.ok(await waitFor(() => hint.hidden), 'gone after the save');
  } finally {
    o.w.close();
  }
});

test('a switch for a third-party lookup shows the stored state and follows the server', async () => {
  let refuse = true;
  const o = await settings({
    '/v2/settings/raw': { ...RAW, settings: { ...RAW.settings, brickinstructions_scans: '1' } },
    '/v2/settings': () =>
      refuse ? { $status: 400, success: false, error: 'Abgelehnt', code: 'invalid' } : { success: true },
  });
  try {
    const box = o.d.getElementById('lookup-balance');
    assert.deepEqual([box.checked, o.d.getElementById('lookup-scans').checked], [false, true]);
    const tick = () => {
      box.checked = true;
      box.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    };
    tick();
    assert.ok(await waitFor(() => toasts(o.d).includes('Abgelehnt')));
    assert.equal(box.checked, false, 'a refusal keeps the old state');
    refuse = false;
    tick();
    assert.ok(await waitFor(() => box.checked));
    assert.equal(posts(o.calls, '/v2/settings').at(-1).gift_card_balance_lookup, '1');
  } finally {
    o.w.close();
  }
});

test('registration says it rests without mail delivery and follows the server', async () => {
  let refuse = true;
  const o = await settings({
    '/v2/auth/registration-status': { enabled: true, mail_delivery: false },
    '/v2/settings': () =>
      refuse ? { $status: 400, success: false, error: 'Abgelehnt', code: 'invalid' } : { success: true },
  });
  try {
    const hint = o.d.getElementById('reg-mail-hint');
    assert.ok(await waitFor(() => !hint.hidden), 'the hint appears');
    assert.match(hint.textContent, /Ruht/);
    const box = o.d.getElementById('reg-enabled');
    box.checked = false;
    box.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => toasts(o.d).includes('Abgelehnt')));
    assert.equal(box.checked, true, 'a refusal keeps the old state');
    refuse = false;
    box.checked = false;
    box.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => toasts(o.d).includes('Registrierung gespeichert')));
    assert.equal(box.checked, false);
  } finally {
    o.w.close();
  }
});

test('refused single values, credentials and design are reported', async () => {
  const no = { $status: 400, success: false, error: 'Wert abgelehnt', code: 'invalid' };
  const o = await settings({
    '/v2/admin/cache-ttl': (/** @type {string} */ _u, /** @type {any} */ r) =>
      r.method === 'POST' ? no : { success: true, ttl: '24' },
    '/v2/admin/default-condition': (/** @type {string} */ _u, /** @type {any} */ r) =>
      r.method === 'POST' ? no : { success: true, condition: 'N' },
    '/v2/settings/default-condition': { success: true, condition: 'U' },
    '/v2/settings': no,
    '/v2/settings/admin/theme': no,
  });
  try {
    const change = (/** @type {string} */ id, /** @type {string} */ value) => {
      o.d.getElementById(id).value = value;
      o.d.getElementById(id).dispatchEvent(new o.w.Event('change', { bubbles: true }));
    };
    change('mon-cache-ttl', '168');
    change('mon-default-condition', 'U');
    change('mon-default-currency', 'CHF');
    o.d.getElementById('btn-sav-bs').click();
    change('mon-app-theme', 'classic');
    assert.ok(await waitFor(() => /Wert abgelehnt×3/.test(toasts(o.d))), toasts(o.d));
    assert.ok(await waitFor(() => /nicht geklappt/.test(toasts(o.d))), 'credential and design without server text');
    assert.ok(
      await waitFor(() => o.calls.some(c => c.method === 'POST' && c.url.endsWith('/v2/settings/admin/theme'))),
    );
    assert.equal(posts(o.calls, '/v2/admin/api-limits').length, 0, 'no limit after a refused credential');
  } finally {
    o.w.close();
  }
});

test('the design applies the theme in effect for this account', async () => {
  const o = await settings({
    '/v2/settings/admin/theme': { success: true },
    '/v2/settings/theme': { success: true, theme: 'classic', preset: 'classic', own: null },
  });
  try {
    const select = o.d.getElementById('mon-app-theme');
    select.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => posts(o.calls, '/v2/settings/admin/theme').length === 1));
    assert.ok(
      await waitFor(() => o.calls.filter(c => c.url.endsWith('/v2/settings/theme')).length >= 2),
      'the theme in effect is read back',
    );
  } finally {
    o.w.close();
  }
});

test('clearing everything without numbers asks without a number; a refusal is shown', async () => {
  const o = await settings({
    '/v2/admin/cache-stats': {
      success: true,
      prices: 0,
      subsets: 0,
      catalog: 0,
      price_stale: 0,
      rate_limits: null,
      last_backup_at: null,
      degraded: ['cache'],
    },
    '/v2/admin/cache-clear': { $status: 500, success: false, error: 'Leeren fehlgeschlagen', code: 'internal' },
  });
  try {
    o.d.getElementById('btn-clr-all-cache').click();
    assert.ok(await waitFor(() => o.d.getElementById('confirm-modal').classList.contains('open')), 'asks first');
    assert.doesNotMatch(o.d.getElementById('cd-msg').textContent, /\b0\b/);
    o.d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => toasts(o.d).includes('Leeren fehlgeschlagen')));
    assert.deepEqual(posts(o.calls, '/v2/admin/cache-clear')[0], { all: true });
  } finally {
    o.w.close();
  }
});

test('section links mark the open section; checking a source shows success or a plain failure', async () => {
  let ok = true;
  const o = await settings({
    '/v2/settings/test-source': () =>
      ok
        ? { success: true }
        : { $status: 502, success: false, error: 'kaputt', $contractViolating: 'a proxy without code' },
  });
  try {
    o.d.querySelector('[data-click="settingsSection"][data-arg="settings-smtp"]').click();
    assert.ok(o.d.getElementById('settings-smtp').classList.contains('settings-active'));
    assert.equal(
      o.d.querySelector('[data-click="settingsSection"][data-arg="settings-smtp"]').getAttribute('aria-current'),
      'page',
    );
    o.d.querySelector('[data-click="settingsSection"][data-arg="settings-bl"]').click();
    const check = o.d.querySelector('[data-click="checkSettingsSource"][data-arg="bricklink"]');
    check.click();
    const status = o.d.getElementById('check-bricklink');
    assert.ok(await waitFor(() => status.classList.contains('source-ok')), status.className);
    assert.match(status.textContent, /Verbindung steht/);
    ok = false;
    check.click();
    assert.ok(await waitFor(() => status.classList.contains('source-error')), status.className);
    assert.ok(status.textContent.trim());
  } finally {
    o.w.close();
  }
});

test('the monitor names the backup age, the quotas and the unbound accesses', async () => {
  const day = 86_400_000;
  const cases = [
    [null, /keine gefunden/, { unbound_families: 3, required_from: '2027-03-01' }, /Pflicht ab 01\.03\.2027/],
    [
      new Date(Date.now() - 1000).toISOString(),
      /heute/,
      { unbound_families: 0, required_from: /** @type {null} */ (null) },
      /nicht verlangt/,
    ],
    [
      new Date(Date.now() - 9 * day).toISOString(),
      /älter als eine Woche/,
      { unbound_families: 1, unattested_families: 2, required_from: /** @type {null} */ (null) },
      /1/,
    ],
  ];
  for (const [backup, backupText, binding, bindingText] of cases) {
    const o = await openUi({
      '/v2/admin/cache-stats': {
        success: true,
        prices: 5,
        subsets: 2,
        catalog: 7,
        price_stale: 0,
        last_backup_at: backup,
        degraded: ['subsets'],
        rate_limits: {
          bricklink: { count: 120, limit: 4000, remaining: 3880 },
          rebrickable: { count: 0, limit: 0, remaining: 0 },
          brickset: { count: 5, limit: 100, remaining: 95 },
        },
      },
      '/v2/admin/request-binding': { success: true, .../** @type {object} */ (binding) },
    });
    try {
      await switchTab(o.w, 'monitor');
      const backupEl = o.d.getElementById('cs-backup');
      assert.ok(
        await waitFor(() => /** @type {RegExp} */ (backupText).test(backupEl.textContent)),
        backupEl.textContent,
      );
      assert.equal(
        !!backupEl.closest('.warn-note'),
        !/heute/.test(backupEl.textContent),
        'a warning without a fresh one',
      );
      assert.equal(backupEl.closest('.mon-numbers'), null, 'not among the numbers of the cache');
      assert.ok(
        await waitFor(() => /** @type {RegExp} */ (bindingText).test(o.d.getElementById('cs-unbound').textContent)),
      );
      const unattested = o.d.getElementById('cs-unattested');
      const n = /** @type {{ unattested_families?: number }} */ (binding).unattested_families;
      assert.equal(unattested.parentElement?.hidden, !n, 'the row without device proof');
      if (n) assert.equal(unattested.textContent, String(n));
      assert.ok(await waitFor(() => /120/.test(o.d.getElementById('rl-bricklink').textContent)));
      assert.match(toasts(o.d), /Unvollständig/);
    } finally {
      o.w.close();
    }
  }
});

test('without administration rights the settings say so', async () => {
  const o = await openUi({
    '/v2/auth/me': {
      success: true,
      loggedIn: true,
      user: { id: 2, username: 'bert', is_admin: false, secondFactorRequired: false },
    },
  });
  try {
    await switchTab(o.w, 'settings');
    const note = o.d.getElementById('settings-no-access');
    assert.ok(await waitFor(() => note && !note.hidden), 'the sentence appears');
    assert.match(note.textContent, /Kein Zugriff/);
    assert.equal(o.d.getElementById('global-settings-grid').hidden, true);
  } finally {
    o.w.close();
  }
});
