/**
 * The action dispatcher (public/js/generic/actions.js) is not a script gadget:
 * injected markup without script triggers no dangerous action, no
 * mouse hover triggers anything at all, and global functions
 * are not reachable via data-click. Real buttons from templates and from
 * index.html keep working. Checked on the real bundle in jsdom.
 *
 * Counter-checks (measured 01.11.2026, each alone, bundle rebuilt; names
 * in English since phase 2b round 5: `GEFAEHRLICH`→`DANGEROUS`, `NUR`→`ONLY`):
 *   A  DANGEROUS check removed in handle() → red: “injected button
 *      opens the password dialog"
 *   B  mouseenter back in DELEGATED → red: “injected markup triggers no dangerous action”
 *   C  ONLY check for change removed → red: “change with a foreign handler"
 *   D  fallback to window back in resolveAction() → red: “window.open"
 *   E  genuine() removed from userButton() in admin/user-management.js → red: “real
 *      button of the user list works"
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, tick } = require('../helpers/ui');

const USER = {
  success: true,
  users: [
    { id: 1, username: 'anna', is_admin: true, created_at: '2026-10-01T00:00:00Z' },
    { id: 2, username: 'bert', is_admin: false, created_at: '2026-10-02T00:00:00Z' },
  ],
};

async function ui() {
  const o = await openUi({
    '/v2/auth/users': USER,
    '/v2/settings/tokens': { success: true, tokens: [{ token_id: 't1', label: 'Telefon', current: false }] },
  });
  return Object.assign(o, {
    inject: (/** @type {string} */ html) => {
      const div = o.d.createElement('div');
      div.innerHTML = html;
      o.d.body.appendChild(div);
      return div;
    },
    openPwDialog: () => o.d.getElementById('pw-modal').classList.contains('open'),
  });
}

test('injected markup triggers no dangerous action', async () => {
  const { w, d, calls, inject, openPwDialog } = await ui();
  try {
    inject('<button id="x1" data-click="openRpw" data-arg="2">x</button>');
    d.getElementById('x1').click();
    await tick(20);
    assert.equal(openPwDialog(), false, 'injected button opens the password dialog');

    const prior = calls.length;
    inject('<button id="x2" data-click="revokeOtherTokens">x</button>');
    d.getElementById('x2').click();
    await tick(50);
    assert.deepEqual(
      calls.slice(prior).filter(a => a.url.includes('/tokens')),
      [],
      'injected button fetches the token list',
    );

    // loadGallery is harmless and registered: only the event matters here.
    /** @param {number} ab */
    const galleryFetches = ab => calls.slice(ab).filter(a => /\/v2\/sets(\?|$)/.test(a.url.replace(/^.*\/api/, '')));
    let ab = calls.length;
    inject('<div id="x3" data-mouseenter="loadGallery">x</div>');
    d.getElementById('x3').dispatchEvent(new w.MouseEvent('mouseenter'));
    await tick(50);
    assert.deepEqual(galleryFetches(ab), [], 'hovering triggers');

    ab = calls.length;
    inject('<input id="x4" data-change="loadGallery">');
    d.getElementById('x4').dispatchEvent(new w.Event('change', { bubbles: true }));
    await tick(50);
    assert.deepEqual(galleryFetches(ab), [], 'change with a foreign handler');

    // Control: the same handler via click runs — otherwise the two above prove nothing.
    ab = calls.length;
    inject('<button id="x6" data-click="loadGallery">x</button>');
    d.getElementById('x6').click();
    await tick(50);
    assert.ok(galleryFetches(ab).length > 0, 'Kontrolle: loadGallery per Klick ruft /v2/sets ab');

    let opened = 0;
    w.open = () => {
      opened++;
      return /** @type {null} */ (null);
    };
    inject('<button id="x5" data-click="open" data-arg="https://example.org/">x</button>');
    d.getElementById('x5').click();
    await tick(20);
    assert.equal(opened, 0, 'window.open reachable via data-click');
  } finally {
    w.close();
  }
});

test('real buttons from template and markup keep working', async () => {
  const { w, d, calls, openPwDialog } = await ui();
  try {
    d.querySelector('.more-item[data-more-id="settings"]').click();
    const button = () => d.querySelector('#users-tbl [data-click="openRpw"][data-arg="2"]');
    assert.ok(await waitFor(() => button()), 'user list not drawn');
    button().click();
    await tick(20);
    assert.equal(openPwDialog(), true, 'real button of the user list works');
    assert.equal(d.getElementById('rpw-uid').value, '2');

    const prior = calls.length;
    d.querySelector('[data-click="revokeOtherTokens"]').click();
    await tick(50);
    assert.ok(
      calls.slice(prior).some(a => a.url.includes('/tokens')),
      'static button from index.html works',
    );
  } finally {
    w.close();
  }
});
