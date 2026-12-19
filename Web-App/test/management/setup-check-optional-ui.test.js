/**
 * The setup check ("Was fehlt noch zur Einrichtung?") keeps red for what blocks operation; a missing
 * optional step (HTTPS, root certificate) reads "optional, nicht eingerichtet" and is not marked as an error.
 * The colours of both are measured in contrast-designs-browser.
 *
 * Counter-check (measured 06.12.2026, bundle rebuilt): show() again with the class `missing` for every
 * step not done → red: “optional steps are not errors” (https and ca carry `missing`).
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
          { id: 'ca', ok: false, required: false },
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
    await waitFor(() => !!d.getElementById('es-https')?.querySelector('.es-value')?.textContent);
    /** @param {string} id */
    const row = id => {
      const r = d.getElementById(`es-${id}`);
      return {
        cls: [...r.classList].filter(c => c !== 'es-row').sort(),
        value: r.querySelector('.es-value').textContent,
      };
    };
    assert.deepEqual(['database', 'base_url', 'https', 'ca'].map(row), [
      { cls: ['ok'], value: 'bereit' },
      { cls: ['missing'], value: 'fehlt' },
      { cls: ['optional'], value: 'optional, nicht eingerichtet' },
      { cls: ['optional'], value: 'optional, nicht eingerichtet' },
    ]);
  } finally {
    w.close();
  }
});
