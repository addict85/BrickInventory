/**
 * UX review 6 on the real bundle in jsdom: the wanted detail (no empty account row, shimmer
 * instead of "—" while the catalog loads, the catalog's figure count), the wanted list's price
 * caption, the trash colour in the reader's language, the devices' phone summary, the HTTPS hint
 * for non-administrators and the household consent naming its action.
 *
 * Counter-checks (measured 02.12.2026, each on its own, bundle rebuilt):
 *   A  in detailRows() the owner row again for every account (`...owner` → the row always) →
 *      red: “wanted detail: one account, no Konto row”
 *   B  the minifig row starts with DASH again instead of PENDING → red: “… shimmers until the
 *      catalog answers” and “a failed catalog request …”
 *   C  the catalog failure no longer clears the shimmer (`replaceWith(DASH)` dropped) → red: “a failed
 *      catalog request leaves a dash, not a shimmer”
 *   D  the price caption left out of the wanted row → red: “the list names what the price is”
 *   E  trash.js without colorName() (the English name shown) → red: “trash: the colour in German”
 *   F  toggleDeviceDetails() without the class toggle → red: “devices: the phone row opens …”
 *   G  loadTls() with 'tls.without_https' for everyone → red: “HTTPS hint: a non-administrator
 *      is told to ask”
 *   H  household.js without `confirm:` in the step-up → red: “household consent: the button
 *      says „Einladung annehmen“” (button text „Bestätigen“)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor, tick } = require('../helpers/ui');

const ITEM = {
  set_number: '10276-1',
  name: 'Colosseum',
  condition: 'N',
  user_id: 1,
  year: 2020,
  num_parts: 9036,
  market_price: 1249,
  currency: 'CHF',
  created_at: '2026-12-02T08:00:00Z',
};
const CATALOG = { success: true, set: { set_number: '10276-1', name: 'Colosseum', theme_name: 'Icons', minifigs: 2 } };
const ONE = { success: true, members: [{ id: 1, username: 'anna', is_self: true, depth: 0 }] };
const TWO = {
  success: true,
  members: [
    { id: 1, username: 'anna', is_self: true, depth: 0 },
    { id: 2, username: 'ben', is_self: false, depth: 1 },
  ],
};

/** A response that waits until the test lets it go.
 * @param {{ success: boolean; set: { set_number: string; name: string; theme_name: string; minifigs: number; }; }} value
 */
function held(value) {
  /** @type {() => void} */
  let release;
  const p = new Promise(r => (release = () => r(value)));
  return { answer: () => p, release: () => release() };
}

/** @param {import('../helpers/ui').UiDocument} d @param {string} label */
const rowValue = (d, label) =>
  [...d.querySelectorAll('#mk-m-det .dr')]
    .find(r => r.querySelector('.dl')?.textContent.trim() === label)
    ?.querySelector('.dv');

/** @param {Record<string, unknown>} answers */
async function openWanted(answers) {
  const ui = await openUi({ '/v2/wanted': { success: true, item: [ITEM] }, ...answers });
  await switchTab(ui.w, 'wanted');
  assert.ok(await waitFor(() => ui.d.querySelector('#tab-wanted [data-click="openWantedDetail"]')), 'wanted row');
  return ui;
}

test('wanted detail: one account, no Konto row; the catalog row shimmers until the catalog answers', async () => {
  const catalog = held(CATALOG);
  const { w, d } = await openWanted({
    '/v2/sets/household-members': ONE,
    '/v2/catalog/sets/10276-1': catalog.answer,
  });
  try {
    d.querySelector('#tab-wanted [data-click="openWantedDetail"]').click();
    assert.ok(await waitFor(() => rowValue(d, 'Minifiguren')), 'detail rows');
    assert.equal(rowValue(d, 'Konto'), undefined, 'an empty Konto row for a single account');
    assert.ok(rowValue(d, 'Minifiguren').querySelector('.skeleton-value'), 'no shimmer while loading');
    assert.ok(rowValue(d, 'Thema').querySelector('.skeleton-value'), 'no shimmer for the theme');
    assert.ok(!rowValue(d, 'Minifiguren').textContent.includes('—'), 'a dash while loading');
    catalog.release();
    assert.ok(await waitFor(() => rowValue(d, 'Minifiguren').textContent.trim() === '2'), 'the catalog count');
    assert.equal(rowValue(d, 'Thema').textContent.trim(), 'Icons');
  } finally {
    w.close();
  }
});

test('wanted detail: a failed catalog request leaves a dash, not a shimmer', async () => {
  const { w, d } = await openWanted({
    '/v2/sets/household-members': ONE,
    '/v2/catalog/sets/10276-1': { $status: 404, success: false, code: 'set_not_in_catalog', error: 'nicht da' },
  });
  try {
    d.querySelector('#tab-wanted [data-click="openWantedDetail"]').click();
    assert.ok(await waitFor(() => rowValue(d, 'Minifiguren')?.textContent.trim() === '—'), 'the dash');
    assert.equal(d.querySelectorAll('#mk-m-det .skeleton-value').length, 0, 'shimmer left behind');
  } finally {
    w.close();
  }
});

test('wanted detail: in a household the Konto row offers the accounts', async () => {
  const { w, d } = await openWanted({ '/v2/sets/household-members': TWO, '/v2/catalog/sets/10276-1': CATALOG });
  try {
    assert.ok(await waitFor(() => d.querySelector('#tab-wanted [data-click="openWantedDetail"]')));
    await tick(50);
    d.querySelector('#tab-wanted [data-click="openWantedDetail"]').click();
    assert.ok(await waitFor(() => rowValue(d, 'Konto')), 'no Konto row in a household');
    assert.deepEqual(
      [...rowValue(d, 'Konto').querySelectorAll('option')].map(o => o.value),
      ['1', '2'],
    );
  } finally {
    w.close();
  }
});

test('the list names what the price is', async () => {
  const { w, d } = await openWanted({ '/v2/sets/household-members': ONE });
  try {
    const box = d.querySelector('#tab-wanted .mk-price-box');
    assert.ok(box, 'a caption box at the price');
    assert.equal(box.querySelector('.price-kind')?.textContent.trim(), 'Marktpreis (Neuware)');
    assert.match(box.querySelector('.mk-price')?.textContent || '', /1.249/);
  } finally {
    w.close();
  }
});

test('trash: the colour in German', async () => {
  const { w, d } = await openUi({
    '/v2/trash': {
      success: true,
      entries: [
        {
          id: 5,
          type: 'teil',
          number: '3001',
          color_id: 0,
          color_name: 'Black',
          label: 'Brick 2 x 4',
          count: 250,
          user_id: 1,
          deleted_at: '2026-12-01T10:00:00Z',
          purge_at: '2026-12-31T10:00:00Z',
        },
      ],
    },
  });
  try {
    d.querySelector('#tab-more [data-more-id="trash"]').click();
    assert.ok(await waitFor(() => d.querySelector('#trash-list .pk-row')), 'trash row');
    const text = d.querySelector('#trash-list .pk-name').textContent.replace(/\s+/g, ' ').trim();
    assert.equal(text, '3001 · Brick 2 x 4 · Schwarz · Anzahl 250');
  } finally {
    w.close();
  }
});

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

test('HTTPS hint: a non-administrator is told to ask, the administrator gets the README', async () => {
  /** @type {[boolean, RegExp][]} */
  const cases = [
    [false, /Bitte den Administrator, HTTPS einzurichten\./],
    [true, /HTTPS mit eigener CA/],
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
      if (folded) assert.match(folded.textContent, /HTTPS mit eigener CA/);
    } finally {
      w.close();
    }
  }
});

test('household consent: the button says „Einladung annehmen“', async () => {
  const { w, d } = await openUi({
    '/v2/settings/household/redeem/check': { success: true, inviter: { id: 2, username: 'beat' } },
    '/v2/settings/household/redeem': {
      $status: 400,
      success: false,
      code: 'current_password_required',
      error: 'Bitte bestätigen',
      step_up: 'password',
    },
  });
  try {
    d.querySelector('#tab-more [data-more-id="household"]').click();
    await waitFor(() => !!d.getElementById('household-redeem-code'));
    d.getElementById('household-redeem-code').value = 'ABCD-EFGH-IJKL-MNOP';
    d.querySelector('[data-click="redeemHouseholdInvite"]').click();
    assert.ok(await waitFor(() => d.getElementById('stepup-modal').classList.contains('open')), 'consent dialog');
    assert.equal(d.getElementById('su-confirm').textContent.trim(), 'Einladung annehmen');
    d.getElementById('su-cancel').click();
    // Any other proof keeps the plain word.
    assert.ok(await waitFor(() => !d.getElementById('stepup-modal').classList.contains('open')));
  } finally {
    w.close();
  }
});
