/**
 * The owner's page of the shares (views/shares/shares.js) in jsdom: without mail delivery the form
 * is locked and says why, a new share needs address, name and a view, a refusal stands at its field,
 * and extending, resending and revoking (after a question) each report and reload the list.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  loadShares() no longer disables the form without mail → red: “without mail the form is locked
 *      and says why”
 *   B  createShare() without the check for a missing name → red: “a new share needs address, name and
 *      a view” (POST sent)
 *   C  FIELDS without share_email_invalid → red: “a refused address stands at its field”
 *   D  revokeShare() without confirmDelete() → red: “extend, resend and revoke report and reload”
 *      (revoked before the question was answered)
 * Counter-checks (each alone, bundle rebuilt):
 *   E  #share-prices without `disabled` in views/shares/shares.html → red: “purchase prices only
 *      with finances” (usable without finances)
 *   F  createShare() sending the box as it stands → red: the same test (true without finances)
 * Counter-checks (15.12.2026, each alone, bundle rebuilt):
 *   G  createShare() calling api() directly instead of withStepUp() → red: “creating and extending ask
 *      for the proof …” (no dialog, the refusal stays)
 *   H  the same in extendShare() → red: the same test
 *   I  (15.12.2026) views/shares/shares.html without the <form data-submit> around the fields → red:
 *      “Enter in a field invites” (no POST)
 *   J  (20.12.2026) #share-invite back to type="button" → red: “Enter in a field invites” (the form has
 *      no default button, pressEnter() clicks nothing)
 *   K  (02.01.2027) class admin-only and hidden removed from .operator-details in views/shares/shares.html → red:
 *      “without mail the form is locked and says why” (user; patch)
 *   L  (02.01.2027) loadShares() without hiding the form → red: “without mail the form is locked and says why” (both)
 *   M  (2.1.2027) revokeShare() without loadShares() → red: “extend, resend and revoke report and reload”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, pressEnter, view, waitFor } = require('../helpers/ui');

/** @param {number} id */
const share = (id, o = {}) => ({
  id,
  email: `gast${id}@example.org`,
  invitee_name: `Gast ${id}`,
  owner_name: 'Anna',
  views: ['sets', 'finances'],
  show_purchase_prices: true,
  language: 'de',
  created_at: '2026-12-01T10:00:00Z',
  expires_at: '2027-03-01T10:00:00Z',
  revoked_at: /** @type {null} */ (null),
  last_opened_at: /** @type {null} */ (null),
  status: 'active',
  devices: 1,
  recent: /** @type {unknown[]} */ ([]),
  ...o,
});

/** @param {object} answers @param {{ mail?: boolean, shares?: object[] }} [o] */
async function shares(answers, o = {}) {
  const ui = await openUi({
    '/v2/shares': (/** @type {string} */ _u, /** @type {import('../helpers/ui').UiRequest} */ req) =>
      req.method === 'POST'
        ? { success: true, share: share(9) }
        : { success: true, mail_ready: o.mail ?? true, shares: o.shares ?? [] },
    ...answers,
  });
  await view(ui.w, 'shares');
  assert.ok(await ui.waitFor(() => ui.d.getElementById('shares-list').textContent.trim()), 'the list arrived');
  return ui;
}

const USER = { success: true, loggedIn: true, user: { id: 2, username: 'bert', is_admin: false } };

const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('toasts').textContent;

for (const admin of [true, false])
  test(`without mail the form is locked and says why (${admin ? 'administrator' : 'user'})`, async () => {
    const { w, d } = await shares(admin ? {} : { '/v2/auth/me': USER }, { mail: false });
    try {
      assert.equal(d.getElementById('shares-form').disabled, true);
      assert.equal(d.getElementById('shares-form').hidden, true, 'a long form nobody can send');
      assert.equal(d.getElementById('shares-mail-missing').hidden, false);
      assert.equal(
        d.querySelector('#shares-mail-missing .operator-details').hidden,
        !admin,
        'the variable name is for an administrator only',
      );
      assert.doesNotMatch(d.querySelector('#shares-mail-missing > span').textContent, /APP_BASE_URL/);
      assert.equal(d.getElementById('shares-list').textContent.trim(), 'Noch keine Freigaben.');
      assert.match(d.querySelector('#share-days option').textContent, /\d+ Tage/);
    } finally {
      w.close();
    }
  });

test('a new share needs address, name and a view', async () => {
  const { w, d, calls } = await shares({});
  try {
    const invite = () => d.getElementById('share-invite').click();
    invite();
    assert.equal(d.getElementById('share-email').getAttribute('aria-invalid'), 'true', 'address missing');
    d.getElementById('share-email').value = 'ben@example.org';
    invite();
    assert.equal(d.getElementById('share-invitee').getAttribute('aria-invalid'), 'true', 'name missing');
    d.getElementById('share-invitee').value = 'Ben';
    for (const box of d.querySelectorAll('input[name="share-view"]')) box.checked = false;
    invite();
    assert.ok(await waitFor(() => toasts(d).length > 0), 'a view is needed');
    assert.ok(!calls.some(c => c.method === 'POST' && c.url.endsWith('/v2/shares')), 'nothing sent yet');

    d.querySelector('input[name="share-view"][value="sets"]').checked = true;
    d.getElementById('share-owner').value = 'Anna';
    d.getElementById('share-days').value = '30';
    invite();
    assert.ok(await waitFor(() => toasts(d).includes('Einladung an ben@example.org verschickt.')), toasts(d));
    const sent = JSON.parse(
      /** @type {import('../helpers/ui').UiCall} */ (
        calls.find(c => c.method === 'POST' && c.url.endsWith('/v2/shares'))
      ).body,
    );
    assert.equal(sent.email, 'ben@example.org');
    assert.equal(sent.invitee_name, 'Ben');
    assert.equal(sent.owner_name, 'Anna');
    assert.deepEqual(sent.views, ['sets']);
    assert.equal(sent.valid_days, 30);
    assert.equal(d.getElementById('share-email').value, '', 'form emptied');
  } finally {
    w.close();
  }
});

test('Enter in a field invites', async () => {
  const { w, d, calls } = await shares({});
  try {
    d.getElementById('share-email').value = 'ben@example.org';
    const name = d.getElementById('share-invitee');
    name.value = 'Ben';
    pressEnter(name);
    assert.ok(
      await waitFor(() => calls.some(c => c.method === 'POST' && c.url.endsWith('/v2/shares'))),
      'POST /v2/shares sent',
    );
  } finally {
    w.close();
  }
});

test('purchase prices only with finances', async () => {
  const { w, d, calls } = await shares({});
  try {
    const prices = d.getElementById('share-prices');
    const finances = d.querySelector('input[name="share-view"][value="finances"]');
    assert.equal(prices.checked, true, "on by default (owner's decision)");
    assert.equal(prices.disabled, true, 'greyed out without finances');
    d.getElementById('share-email').value = 'ben@example.org';
    d.getElementById('share-invitee').value = 'Ben';
    d.getElementById('share-invite').click();
    const posted = () => calls.filter(c => c.method === 'POST' && c.url.endsWith('/v2/shares'));
    assert.ok(await waitFor(() => posted().length === 1), 'sent');
    assert.equal(JSON.parse(posted()[0].body).show_purchase_prices, false, 'without finances no prices');

    finances.checked = true;
    finances.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.equal(prices.disabled, false, 'usable with finances');
    d.getElementById('share-email').value = 'cleo@example.org';
    d.getElementById('share-invitee').value = 'Cleo';
    d.getElementById('share-invite').click();
    assert.ok(await waitFor(() => posted().length === 2), 'sent again');
    assert.equal(JSON.parse(posted()[1].body).show_purchase_prices, true);
  } finally {
    w.close();
  }
});

test('a refused address stands at its field', async () => {
  const { w, d } = await shares({
    '/v2/shares': (/** @type {string} */ _u, /** @type {import('../helpers/ui').UiRequest} */ req) =>
      req.method === 'POST'
        ? { $status: 400, success: false, code: 'share_email_invalid', error: 'Diese Adresse geht nicht.' }
        : { success: true, mail_ready: true, shares: /** @type {unknown[]} */ ([]) },
  });
  try {
    d.getElementById('share-email').value = 'kaputt@';
    d.getElementById('share-invitee').value = 'Ben';
    d.querySelector('input[name="share-view"][value="sets"]').checked = true;
    d.getElementById('share-invite').click();
    assert.ok(await waitFor(() => d.getElementById('share-email').getAttribute('aria-invalid') === 'true'));
    assert.match(d.getElementById('tab-shares').textContent, /Diese Adresse geht nicht\./);
  } finally {
    w.close();
  }
});

test('extend, resend and revoke report and reload', async () => {
  let held = [share(1), share(2)];
  const { w, d, calls } = await shares({
    '/v2/shares': () => ({ success: true, mail_ready: true, shares: held }),
    '/v2/shares/1/extend': { success: true, share: share(1, { expires_at: '2027-06-01T10:00:00Z' }) },
    '/v2/shares/1/resend': { success: true, share: share(1) },
    '/v2/shares/1/revoke': () => {
      held = [share(2)];
      return { success: true, share: share(1, { status: 'revoked', revoked_at: '2026-12-05T10:00:00Z' }) };
    },
  });
  try {
    const list = d.getElementById('shares-list');
    assert.match(list.textContent, /Gast 1/);
    const loads = () => calls.filter(c => c.method === 'GET' && c.url.endsWith('/v2/shares')).length;
    const before = loads();
    list.querySelector('[data-click="extendShare"]').click();
    assert.ok(await waitFor(() => toasts(d).includes('verlängert bis')), toasts(d));
    list.querySelector('[data-click="resendShare"]').click();
    assert.ok(await waitFor(() => toasts(d).includes('Neuer Link an gast1@example.org')), toasts(d));
    d.getElementById('shares-list').querySelector('[data-click="revokeShare"]').click();
    assert.ok(await waitFor(() => d.getElementById('confirm-modal').classList.contains('open')), 'asks first');
    assert.ok(!calls.some(c => c.url.endsWith('/revoke')), 'not before the answer');
    d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => toasts(d).includes('Freigabe widerrufen.')), toasts(d));
    assert.ok(await waitFor(() => loads() >= before + 3), 'each action reloads the list');
    assert.ok(await waitFor(() => !/Gast 1/.test(d.getElementById('shares-list').textContent)), 'the entry is gone');
    assert.match(d.getElementById('shares-list').textContent, /Gast 2/);
  } finally {
    w.close();
  }
});

test('creating and extending ask for the proof the server wants and send it', async () => {
  /** @type {{ password?: string }[]} */
  const bodies = [];
  const proven = (/** @type {object} */ answer) => (/** @type {string} */ _u, /** @type {any} */ req) => {
    if (req.method !== 'POST') return { success: true, mail_ready: true, shares: [share(1)] };
    const body = JSON.parse(req.body);
    bodies.push(body);
    return body.password
      ? answer
      : { $status: 400, success: false, code: 'current_password_required', error: 'Passwort', step_up: 'password' };
  };
  const { w, d } = await shares({
    '/v2/shares': proven({ success: true, share: share(9) }),
    '/v2/shares/1/extend': proven({ success: true, share: share(1, { expires_at: '2027-06-01T10:00:00Z' }) }),
  });
  const prove = async () => {
    assert.ok(await waitFor(() => d.getElementById('stepup-modal').classList.contains('open')), 'no dialog');
    d.getElementById('su-pw').value = 'Mein-Passwort-1';
    d.getElementById('su-confirm').click();
  };
  try {
    d.getElementById('share-email').value = 'ben@example.org';
    d.getElementById('share-invitee').value = 'Ben';
    d.getElementById('share-invite').click();
    await prove();
    assert.ok(await waitFor(() => toasts(d).includes('Einladung an ben@example.org verschickt.')), toasts(d));
    d.getElementById('shares-list').querySelector('[data-click="extendShare"]').click();
    await prove();
    assert.ok(await waitFor(() => toasts(d).includes('verlängert bis')), toasts(d));
    assert.deepEqual(
      bodies.map(b => b.password ?? null),
      [null, 'Mein-Passwort-1', null, 'Mein-Passwort-1'],
    );
  } finally {
    w.close();
  }
});
