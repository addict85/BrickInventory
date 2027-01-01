/**
 * The HTTPS hint tells a non-administrator to ask, and gives the administrator the README, on the real bundle in jsdom.
 *
 * Counter-checks (measured 02.12.2026, each on its own, bundle rebuilt):
 *   A  loadTls() with 'tls.without_https' for everyone → red: “HTTPS hint: a non-administrator
 *      is told to ask”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

test('HTTPS hint: a non-administrator is told to ask, the administrator gets the README', async () => {
  /** @type {[boolean, RegExp][]} */
  const cases = [
    [false, /Bitte den Administrator, HTTPS einzurichten\./],
    [true, /README, «Reverse-Proxy»/],
  ];
  for (const [admin, expected] of cases) {
    const { w, d } = await openUi({
      '/v2/auth/me': {
        success: true,
        loggedIn: true,
        user: { id: 1, username: 'anna', is_admin: admin, secondFactorRequired: false },
      },
      '/v2/settings/tls': { success: true, https: false, fp: null },
    });
    try {
      d.querySelector('#tab-more [data-more-id="app"]').click();
      assert.ok(
        await waitFor(() => expected.test(d.getElementById('tls-surface')?.textContent ?? '')),
        `admin ${admin}`,
      );
      // The README only inside the folded detail, and only for the administrator.
      const folded = d.querySelector('#tls-surface details');
      assert.equal(!!folded, admin, `details for admin ${admin}`);
      if (folded) assert.match(folded.textContent, /README, «Reverse-Proxy»/);
    } finally {
      w.close();
    }
  }
});
