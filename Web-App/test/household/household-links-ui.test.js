/**
 * The household view (views/household/household.js) in jsdom: parents and sub-accounts each get
 * their own unlink after a question naming the account, an invitation code is shown and copied (or
 * selected when the clipboard refuses), and a former link can be dismissed.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  unlinkHousehold() sends main_user_id instead of sub_user_id → red: “a sub-account and a parent
 *      are unlinked each from its own side”
 *   B  unlinkFromParent() without confirmDelete() → red: same test (unlinked before the answer)
 *   C  copyHouseholdInvite() without the fallback (no select()) → red: “the invitation code is shown
 *      and copied, or selected when the clipboard refuses”
 *   D  dismissFormerLink() does not reload the household → red: “a former link can be dismissed”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, view, waitFor } = require('../helpers/ui');

const STATE = (o = {}) => ({
  success: true,
  view: /** @type {unknown[]} */ ([]),
  is_main: true,
  is_sub: true,
  currency: 'CHF',
  linked_to: /** @type {null} */ (null),
  parents: [{ id: 7, username: 'oma' }],
  sub_accounts: [{ id: 8, username: 'tim', depth: 1, is_self: false }],
  open_invites: 0,
  former_links: [{ id: 9, username: 'lea', via: 'tim' }],
  ...o,
});

/** @param {object} answers @param {{ before?: (w: any) => void }} [opt] */
async function household(answers, opt = {}) {
  const o = await openUi({ '/v2/settings/household': STATE(), ...answers }, opt);
  await view(o.w, 'household');
  assert.ok(await o.waitFor(() => o.d.querySelector('#household-state [data-click="unlinkHousehold"]')), 'rendered');
  return o;
}

const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('toasts').textContent;

test('a sub-account and a parent are unlinked each from its own side', async () => {
  const { w, d, calls } = await household({ '/v2/settings/household/unlink': { success: true, removed: 1 } });
  try {
    const state = d.getElementById('household-state');
    assert.match(state.textContent, /Unterkonten \(1\):/);
    state.querySelector('[data-click="unlinkHousehold"]').click();
    assert.ok(await waitFor(() => d.getElementById('confirm-modal').classList.contains('open')), 'asks first');
    assert.match(d.getElementById('cd-title').textContent, /tim/);
    d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => toasts(d).includes('Verknüpfung gelöst.')), toasts(d));
    d.querySelector('#household-state [data-click="unlinkFromParent"]').click();
    assert.ok(await waitFor(() => d.getElementById('confirm-modal').classList.contains('open')), 'asks again');
    assert.match(d.getElementById('cd-title').textContent, /oma/);
    const sent = () => calls.filter(c => c.url.endsWith('/household/unlink')).map(c => JSON.parse(c.body));
    assert.equal(sent().length, 1, 'not before the answer');
    d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => sent().length === 2), 'second unlink');
    assert.deepEqual(sent(), [{ sub_user_id: 8 }, { main_user_id: 7 }]);
  } finally {
    w.close();
  }
});

test('the invitation code is shown and copied, or selected when the clipboard refuses', async () => {
  let copied = '';
  let refuse = false;
  const { w, d } = await household(
    { '/v2/settings/household/invite': { success: true, code: 'HAUS-1234', expires_in: 86400 } },
    {
      before: win =>
        Object.defineProperty(win.navigator, 'clipboard', {
          value: {
            writeText: async (/** @type {string} */ v) => {
              if (refuse) throw new Error('denied');
              copied = v;
            },
          },
        }),
    },
  );
  try {
    d.querySelector('[data-click="createHouseholdInvite"]').click();
    assert.ok(await waitFor(() => d.getElementById('household-invite-code').value === 'HAUS-1234'), 'code shown');
    assert.equal(d.getElementById('household-invite-out').hidden, false);
    d.querySelector('[data-click="copyHouseholdInvite"]').click();
    assert.ok(await waitFor(() => toasts(d).includes('Code kopiert.')), toasts(d));
    assert.equal(copied, 'HAUS-1234');
    refuse = true;
    const field = d.getElementById('household-invite-code');
    let selected = false;
    field.select = () => {
      selected = true;
    };
    d.querySelector('[data-click="copyHouseholdInvite"]').click();
    assert.ok(await waitFor(() => toasts(d).includes('bitte von Hand kopieren')), toasts(d));
    assert.equal(selected, true, 'the code is selected for copying by hand');
  } finally {
    w.close();
  }
});

test('a former link can be dismissed', async () => {
  let dismissed = false;
  const { w, d, calls } = await household({
    '/v2/settings/household': () => STATE(dismissed ? { former_links: [] } : {}),
    '/v2/settings/household/former/dismiss': () => {
      dismissed = true;
      return { success: true, removed: 1 };
    },
  });
  try {
    assert.match(d.getElementById('household-state').textContent, /lea/);
    d.querySelector('#household-state [data-click="dismissFormerLink"]').click();
    assert.ok(await waitFor(() => !/lea/.test(d.getElementById('household-state').textContent)), 'the hint went');
    const sent = calls.find(c => c.url.endsWith('/former/dismiss'));
    assert.ok(sent);
    assert.deepEqual(JSON.parse(sent.body), { sub_user_id: 9 });
  } finally {
    w.close();
  }
});
