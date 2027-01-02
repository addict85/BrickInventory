/**
 * If the configuration import skips SMTP values, the UI names them:
 * the server sends the list in smtp_uebergangen, a message shows it.
 *
 * Counter-check (measured on 29.10.2026): in importConfig() the message about
 * smtp_uebergangen removed → red: “the skipped SMTP fields stand in one message”.
 *
 * The server names the scope as a code (`scope`), the UI words it.
 * Counter-check (08.12.2026): in config-transfer.js the scope text left out of the
 * status line → red: “the status line names the scope in the reader's language”.
 *
 * Counter-check (02.01.2027): importConfig() calling the route without withAdminStepUp() → red: “the import asks
 * for the proof the server wants”.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

test('the skipped SMTP fields stand in one message', async () => {
  const { w, d } = await openUi({
    '/v2/settings/import': {
      success: true,
      imported: 3,
      scope: 'all',
      smtp_skipped: ['smtp_host', 'smtp_insecure_tls'],
    },
  });
  try {
    await switchTab(w, 'settings');
    assert.ok(await waitFor(() => d.getElementById('cfg-import-file')), 'the settings tab arrived');
    const field = d.getElementById('cfg-import-file');
    Object.defineProperty(field, 'files', { value: [new w.File(['{}'], 'konfig.json')] });
    field.dispatchEvent(new w.Event('change', { bubbles: true }));
    const found = await waitFor(() => d.body.textContent.includes('Nicht übernommen: smtp_host, smtp_insecure_tls'));
    assert.ok(found, 'no message with the skipped fields');
    assert.match(
      d.getElementById('cfg-import-status').textContent,
      /Globale und Benutzer-Einstellungen importiert: smtp_host/,
      "the status line names the scope in the reader's language",
    );
  } finally {
    w.close();
  }
});

test('the import asks for the proof the server wants and sends the file with it', async () => {
  let asked = 0;
  const { w, d, calls } = await openUi({
    '/v2/settings/import': () =>
      asked++
        ? { success: true, imported: 3, scope: 'all', smtp_skipped: /** @type {string[]} */ ([]) }
        : { $status: 403, success: false, code: 'current_password_required', error: 'Passwort', step_up: 'password' },
  });
  try {
    await switchTab(w, 'settings');
    assert.ok(await waitFor(() => d.getElementById('cfg-import-file')), 'the settings tab arrived');
    const field = d.getElementById('cfg-import-file');
    Object.defineProperty(field, 'files', { value: [new w.File(['{}'], 'konfig.json')] });
    field.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => d.getElementById('stepup-modal').classList.contains('open')), 'no proof dialog');
    d.getElementById('su-pw').value = 'geheim-genug';
    d.getElementById('su-confirm').click();
    assert.ok(await waitFor(() => d.body.textContent.includes('3 ')), 'the import went through');
    const sent = calls.filter(c => c.url.endsWith('/v2/settings/import')).map(c => c.body);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].get('admin_password'), 'geheim-genug');
    assert.equal(sent[1].get('file').name, 'konfig.json');
  } finally {
    w.close();
  }
});
