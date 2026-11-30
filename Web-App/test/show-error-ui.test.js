/**
 * showError() (public/js/messages.js), the one error toast for a failed request: the server's
 * sentence when it sent one, otherwise the general "Fehler" — never an empty red box. Driven
 * through a real caller (restoring from the trash), as the user meets it.
 *
 * Counter-checks (measured 30.11.2026):
 *   A  showError() without the fallback (`toast(result?.error, 'error')`) → red: “without a
 *      sentence it says Fehler …”
 *   B  showError() as type 'info' → red: both checks (no error toast)
 *   C  restore() in trash.js back to `if (!d?.success) return false;` without a message → red:
 *      “the server's sentence …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('./helpers/ui');

const errors = d => [...d.querySelectorAll('#toasts .toast.error')].map(t => t.textContent);

async function restoreWith(answer) {
  const o = await openUi({ '/v2/trash/5/restore': answer, '/v2/trash': { success: true, entries: [] } });
  const button = o.d.createElement('button');
  button.dataset.click = 'restoreFromTrash';
  button.dataset.arg = '5';
  o.d.body.append(button);
  button.click();
  await waitFor(() => errors(o.d).length > 0, 2000);
  return o;
}

test("the server's sentence is the message, as an error toast", async () => {
  const o = await restoreWith({ $status: 409, success: false, code: 'conflict', error: 'Set existiert schon' });
  try {
    const shown = errors(o.d);
    assert.equal(shown.length, 1);
    assert.match(shown[0], /Set existiert schon/);
  } finally {
    o.w.close();
  }
});

test('without a sentence it says Fehler instead of nothing', async () => {
  // Saving the app design passes no sentence on purpose: the general text must stand there.
  const o = await openUi({
    '/v2/settings/admin/theme': { $status: 403, success: false, code: 'forbidden', error: 'Nur für Verwalter' },
  });
  try {
    const select = o.d.getElementById('mon-app-theme');
    select.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    await waitFor(() => errors(o.d).length > 0, 2000);
    const shown = errors(o.d);
    assert.equal(shown.length, 1);
    assert.match(shown[0], /^Fehler/);
  } finally {
    o.w.close();
  }
});
