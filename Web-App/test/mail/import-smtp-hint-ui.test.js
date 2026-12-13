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
