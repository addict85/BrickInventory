/**
 * The setup check ("Was fehlt noch zur Einrichtung?") keeps red for what blocks operation; a missing
 * optional step (HTTPS) reads "optional, nicht eingerichtet" and is not marked as an error.
 * The colours of both are measured in contrast-designs-browser.
 *
 * Counter-check (measured 06.12.2026, bundle rebuilt): show() again with the class `missing` for every
 * step not done → red: “optional steps are not errors” (https carries `missing`).
 * Counter-check C: the line that hides #es-ca removed → red: the same test (a certificate to install is announced
 * although the server has none).
 * Counter-check B: buildRows() writing the administrator's name for every reader again → red: the same test
 * (“Startpasswort ersetzt” signed out, where the server never says it).
 * Counter-check D (02.01.2027): rowId() back to `es-${id}` → red: the same test. The id es-ca stood twice then: the
 * row was hidden instead of the section, and everyone was told to install a root certificate.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

test('optional steps are not errors', async () => {
  const { w, d } = await openUi(
    {
      '/v2/setup/state': {
        success: true,
        done: false,
        configured: false,
        steps: [
          { id: 'database', ok: true, required: true },
          { id: 'base_url', ok: false, required: true },
          { id: 'https', ok: false, required: false },
          { id: 'account', ok: true, required: true },
        ],
        ca: { existing: false, download: '/ca.crt' },
        base_url: null,
        https: false,
        degraded: [],
      },
    },
    { loggedIn: false },
  );
  try {
    await waitFor(() => !!d.getElementById('btn-setup-check'));
    d.getElementById('btn-setup-check').click();
    await waitFor(() => !!d.getElementById('es-row-https')?.querySelector('.es-value')?.textContent);
    /** @param {string} id */
    const row = id => {
      const r = d.getElementById(`es-row-${id}`);
      return {
        cls: [...r.classList].filter(c => c !== 'es-row').sort(),
        value: r.querySelector('.es-value').textContent,
      };
    };
    assert.deepEqual(['database', 'base_url', 'https'].map(row), [
      { cls: ['ok'], value: 'bereit' },
      { cls: ['missing'], value: 'fehlt' },
      { cls: ['optional'], value: 'optional, nicht eingerichtet' },
    ]);
    assert.equal(d.querySelectorAll('#es-ca').length, 1, 'an id twice: the row would be hidden instead of the section');
    assert.equal(d.querySelector('section.es-ca').hidden, true, 'a public certificate needs no root to install');
    assert.equal(d.querySelector('#es-row-account .es-name').textContent, 'Konto angelegt');
  } finally {
    w.close();
  }
});
