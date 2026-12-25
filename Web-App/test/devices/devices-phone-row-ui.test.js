/**
 * On the phone a device row is a summary that opens its details on a tap, on the real bundle in jsdom.
 *
 * Counter-checks (measured 02.12.2026, each on its own, bundle rebuilt):
 *   A  toggleDeviceDetails() without the class toggle → red: “devices: the phone row opens …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, tick } = require('../helpers/ui');

test('devices: the phone row opens its details on a tap', async () => {
  const { w, d } = await openUi({
    '/v2/settings/tokens': { success: true, tokens: [] },
    '/v2/settings/sessions': {
      success: true,
      sessions: [
        {
          session_id: 'a',
          device: 'Chrome · Linux',
          signed_in_at: '2026-12-01T09:00:00Z',
          last_used: '2026-12-02T09:35:00Z',
          expires_at: '2026-12-09T09:00:00Z',
          current: true,
        },
      ],
    },
  });
  try {
    d.querySelector('#umenu-pop [data-more-id="profile"]').click();
    assert.ok(await waitFor(() => d.querySelector('#tokens-tbl .device-summary button')), 'summary with toggle');
    const row = d.querySelector('#tokens-tbl tbody tr');
    assert.match(row.querySelector('td.device-summary').textContent, /zuletzt 02\.12\.2026/);
    const toggle = row.querySelector('[data-click="toggleDeviceDetails"]');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    toggle.click();
    await tick(10);
    assert.ok(row.classList.contains('device-open'), 'the row is not open');
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    toggle.click();
    await tick(10);
    assert.ok(!row.classList.contains('device-open'), 'the row stays open');
  } finally {
    w.close();
  }
});
