/**
 * Offline the UI locks exactly the buttons whose action changes server state (WRITING_ACTIONS in
 * connection.js) and the searches and filters only the server answers (QUERYING_ACTIONS and
 * data-server-search); reading what is loaded stays free.
 * Every registered action is classified exactly once, otherwise red. In jsdom on the
 * bundle from main.js, which additionally exposes registry and classification.
 *
 * Counter-checks (measured 08.11.2026, each on its own, reset afterwards):
 *   A  'revokeToken' deleted from WRITING_ACTIONS → red: “every
 *      registered action is classified exactly once” and “one button per action”
 *   B  'createLocation' moved to READING_ACTIONS → red: “one button per
 *      action”
 *   C  schreibt() again by the old rule (button.bp/.bd, otherwise name regex
 *      SCHREIB_VERBEN) → red: “one button per action”, “index.html and templates”
 *      and “buttons wired by id”
 *   D  'openTab' additionally in WRITING_ACTIONS → red: “every registered action is classified exactly once” (twice) and “one button per action” (reading locked)
 *   E  data-writing removed on #btn-clr → red: “buttons wired by
 *      id”
 *   F  click lock again only for summary → red: “index.html and templates”
 *      (the delete cross of the tile opens the delete prompt offline)
 *   G  (22.11.2026) SERVED again without [data-change], [data-input] → red: “index.html and
 *      templates” (autosave fields such as the alert threshold stay free offline)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const JS = path.join(ROOT, 'public', 'js');

/** The bundle from main.js, plus registry and classification on window.__rating. */
function buildBundle() {
  const esbuild = require(path.join(ROOT, 'node_modules', 'esbuild'));

  const target = path.join(os.tmpdir(), `offline-einstufung-${process.pid}.js`);
  esbuild.buildSync({
    stdin: {
      contents:
        "import './main.js';\nimport { actionNames } from './core/registry.js';\n" +
        "import { WRITING_ACTIONS, READING_ACTIONS } from './generic/connection.js';\n" +
        "import { loadAllParts } from './core/on-demand.js';\n" +
        "import { QUERYING_ACTIONS } from './generic/action-kinds.js';\n" +
        'window.__rating = { actionNames, WRITING_ACTIONS, READING_ACTIONS, QUERYING_ACTIONS, loadAllParts };\n',
      resolveDir: JS,
      loader: 'js',
      sourcefile: 'einstufung-einstieg.js',
    },
    bundle: true,
    loader: { '.html': 'text' },
    format: 'iife',
    charset: 'utf8',
    outfile: target,
    logLevel: 'error',
  });
  return target;
}

const BUNDLE_FILE = buildBundle();
process.env.TEST_BUNDLE = BUNDLE_FILE;
const { openUi, switchTab, view, waitFor } = require('../helpers/ui');
test.after(() => fs.rmSync(BUNDLE_FILE, { force: true }));

const SERVED = 'button, input[type=file], .import-menu > summary';
/** @param {{ dataset: { offlineLocked: string; }; }} k */
const locked = k => k.dataset.offlineLocked === '1';

/** @param {import('../helpers/ui').UiWindow} w */
async function offline(w) {
  Object.defineProperty(w.navigator, 'onLine', { configurable: true, get: () => false });
  w.dispatchEvent(new w.Event('offline'));
  await waitFor(() => w.document.documentElement.hasAttribute('data-offline'));
}

const TIME = '2026-11-01T10:00:00Z';
const DATA = {
  '/v2/sets': {
    success: true,
    total: 1,
    themes: /** @type {unknown[]} */ ([]),
    sets: [{ set_number: '10294-1', name: 'Titanic', quantity: 1, year: 2021 }],
  },
  '/v2/wanted': {
    success: true,
    item: [{ set_number: '99999-1', name: 'Burg', condition: 'N', user_id: 1, market_price: 12.5, currency: 'EUR' }],
  },
  '/v2/settings/household': {
    success: true,
    is_main: true,
    is_sub: true,
    currency: 'EUR',
    parents: [{ id: 9, username: 'mia' }],
    sub_accounts: [{ id: 7, username: 'ben', is_self: false }],
    open_invites: 0,
    former_links: /** @type {unknown[]} */ ([]),
  },
  '/v2/trash': {
    success: true,
    entries: [
      {
        id: 4,
        kind: 'set',
        number: '42143-1',
        color_id_old: /** @type {null} */ (null),
        designation: 'Ferrari',
        count: 1,
        user_id: 1,
        removed_at: TIME,
        purge_at: TIME,
      },
    ],
  },
  '/v2/settings/tokens': { success: true, tokens: [{ token_id: 't1', label: 'Telefon', current: false }] },
  '/v2/settings/sessions': { success: true, sessions: /** @type {unknown[]} */ ([]) },
  '/v2/vouchers': {
    success: true,
    vouchers: [{ id: 3, number: '…9012', pin: '•••', amount: 50, currency: 'CHF', has_pdf: false }],
  },
  '/v2/storage/locations': {
    success: true,
    locations: [{ id: 1, name: 'Regal A' }],
    preset: /** @type {null} */ (null),
  },
  '/v2/storage': { success: true, locations: [{ location: 'Regal A', sets: 2, parts: 0, minifigs: 0 }] },
  '/v2/alerts': {
    success: true,
    alerts: [
      {
        set_number: '10294-1',
        name: 'Titanic',
        condition: 'N',
        direction: 'below',
        threshold: 249,
        currency_code: 'EUR',
      },
    ],
  },
};

test('every registered action is classified exactly once', async () => {
  const { w } = await openUi();
  try {
    // The parts loaded on demand register their handlers only then (on-demand.js).
    await w.__rating.loadAllParts();
    const { actionNames, WRITING_ACTIONS: s, READING_ACTIONS: l } = w.__rating;
    const names = Array.from(actionNames());
    assert.ok(names.length > 150, `only ${names.length} handlers registered — does the registry still work?`);
    assert.deepEqual(
      names.filter(n => !s.has(n) && !l.has(n)),
      [],
      'not classified: add it in connection.js',
    );
    assert.deepEqual(
      [...s, ...l].filter(n => !names.includes(n)),
      [],
      'classified but not registered',
    );
    assert.deepEqual(
      [...s].filter(n => l.has(n)),
      [],
      'classified twice',
    );
  } finally {
    w.close();
  }
});

test('one button per action: exactly the writing and querying ones are locked offline', async () => {
  const { w, d } = await openUi();
  try {
    await w.__rating.loadAllParts();
    const { actionNames, WRITING_ACTIONS: s, QUERYING_ACTIONS: q } = w.__rating;
    const needs = (/** @type {string} */ n) => s.has(n) || q.has(n);
    const box = d.createElement('div');
    for (const n of actionNames()) {
      const k = d.createElement('button');
      k.setAttribute('data-click', n);
      box.appendChild(k);
    }
    d.getElementById('app').appendChild(box);
    await offline(w);
    const wrong = [...box.children]
      .filter(k => locked(k) !== needs(k.getAttribute('data-click')))
      .map(k => `${k.getAttribute('data-click')}: ${locked(k) ? 'gesperrt' : 'free'}`);
    assert.deepEqual(wrong, []);
    // The actions the old name rule missed, and reading that must stay free.
    /** @param {string} n */
    const button = n => box.querySelector(`[data-click="${n}"]`);
    for (const n of [
      'createLocation',
      'createHouseholdInvite',
      'redeemHouseholdInvite',
      'unlinkFromParent',
      'unlinkHousehold',
      'deleteFromTrashPermanently',
      'emptyTrash',
      'revokeToken',
      'redownloadInstr',
      'retryBricksetQueueEntry',
      'catalogToWanted',
      'writeWantedXml',
      'plFillStock',
      'openRpw',
      'openCapture',
    ])
      assert.equal(button(n).disabled, true, n);
    for (const n of ['openTab', 'toggleFilter', 'closeModal', 'openRbHint', 'copyVoucher', 'loadGallery', 'plGenerate'])
      assert.equal(button(n).disabled, false, n);
  } finally {
    w.close();
  }
});

test('index.html and templates: exactly the writing and querying ones locked offline', async () => {
  const { w, d, calls, settle } = await openUi(DATA);
  try {
    const { WRITING_ACTIONS: s, QUERYING_ACTIONS: q } = w.__rating;
    const needs = (/** @type {string} */ n) => s.has(n) || q.has(n);
    await waitFor(() => d.querySelector('#gallery .sc'));
    await switchTab(w, 'wanted');
    await waitFor(() => d.querySelector('.mk-row'));
    for (const [name, chars] of [
      ['household', '[data-click="unlinkFromParent"]'],
      ['trash', '[data-click="deleteFromTrashPermanently"]'],
      ['profile', '[data-click="revokeToken"]'],
      ['vouchers', '[data-click="deleteVoucher"]'],
      ['locations', '[data-click="deleteLocation"]'],
    ]) {
      await view(w, name);
      assert.ok(await waitFor(() => d.querySelector(chars)), `${name}: ${chars} not marked`);
    }
    // Views and dialogs join the page with their part (views on demand): every template is there once all are.
    await w.__rating.loadAllParts();
    const prior = new Set([...d.querySelectorAll(SERVED)].filter(k => k.disabled));
    await offline(w);
    // What is drawn afterwards is locked by the observer.
    await view(w, 'alerts');
    assert.ok(await waitFor(() => d.querySelector('#alerts-list [data-click="deleteAlert"]')), 'alarms not marked');

    const buttonList = [...d.querySelectorAll('[data-click]')].filter(
      k => !prior.has(k) && !k.closest('#login-screen, .toast'),
    );
    const names = new Set(buttonList.map(k => k.getAttribute('data-click')));
    for (const n of [
      'createLocation',
      'createHouseholdInvite',
      'redeemHouseholdInvite',
      'unlinkFromParent',
      'unlinkHousehold',
      'deleteFromTrashPermanently',
      'emptyTrash',
      'revokeToken',
      'catalogToWanted',
      'writeWantedXml',
      'plFillStock',
      'deleteAlert',
      'delSetStop',
      'stopDeleteWantedItem',
    ])
      assert.ok(names.has(n), `${n} does not occur among the marked buttons`);
    assert.ok([...names].filter(n => !s.has(n)).length > 40, 'too few reading buttons marked');
    // A field that saves on change counts like a writing button, whatever its data-click does.
    const writes = (/** @type {Element} */ k) =>
      k.matches('[data-server-search]') ||
      ['data-click', 'data-change', 'data-input'].some(a => needs(k.getAttribute(a) ?? ''));
    const wrong = buttonList
      .filter(k => locked(k) !== writes(k))
      .map(k => `${k.getAttribute('data-click')}${k.id ? '#' + k.id : ''}: ${locked(k) ? 'gesperrt' : 'free'}`);
    assert.deepEqual(wrong, []);
    // Autosave fields (alert threshold and the like) are locked as well, reading filters stay free.
    const fields = [
      ...d.querySelectorAll('input:not([type=file])[data-change], select[data-change], input[data-input]'),
    ].filter(k => !prior.has(k) && !k.closest('#login-screen'));
    const writers = fields.filter(writes);
    assert.ok(writers.length > 0, 'no saving field marked');
    assert.deepEqual(
      fields
        .filter(k => k.disabled !== writers.includes(k))
        .map(k => `${k.id || k.getAttribute('data-change')}: ${k.disabled ? 'gesperrt' : 'free'}`),
      [],
    );
    // The delete cross of the tile is a <span> without disabled: the click must trigger nothing.
    const beforeCalls = calls.length;
    await switchTab(w, 'gallery');
    d.querySelector('#gallery .delbtn[data-click="delSetStop"]').click();
    await settle();
    assert.equal(d.getElementById('confirm-modal').classList.contains('open'), false, 'delete prompt opened');
    assert.deepEqual(
      calls.slice(beforeCalls).filter(a => a.method !== 'GET'),
      [],
      'written while offline',
    );
  } finally {
    w.close();
  }
});

test('buttons wired by id: data-writing locks, otherwise free', async () => {
  const { w, d } = await openUi();
  try {
    // The add-set dialog joins the page with its first opening; opened once, its #btn-add is there.
    const open = '[data-click="openCapture"][data-arg="set"]';
    assert.ok(await waitFor(() => d.querySelector(open)), 'the gallery offers adding a set');
    /** @type {HTMLElement} */ (d.querySelector(open)).click();
    assert.ok(await waitFor(() => d.getElementById('btn-add')), 'the add-set dialog mounts');
    /** @type {HTMLElement} */ (d.querySelector('[data-click="closeCapture"][data-arg="set"]')).click();
    await offline(w);
    // The monitor's buttons arrive with the admin part, after the page went offline.
    await w.__rating.loadAllParts();
    for (const id of [
      'btn-clr',
      'btn-job-trigger',
      'btn-add',
      'btn-md',
      'btn-sav-prof',
      'cd-confirm',
      'man-detail-del',
      'btn-test-smtp',
      'btn-cancel-import',
    ])
      assert.equal(d.getElementById(id).disabled, true, id);
    for (const id of ['btn-cfg-export', 'btn-logout', 'vg', 'cd-cancel'])
      assert.equal(d.getElementById(id).disabled, false, id);
  } finally {
    w.close();
  }
  // The sign-in page is no longer part of the signed-in one: it is opened signed out.
  const out = await openUi({}, { loggedIn: false });
  try {
    await offline(out.w);
    assert.ok(await waitFor(() => out.d.getElementById('btn-login')), 'the sign-in page is shown');
    assert.equal(
      /** @type {HTMLButtonElement} */ (out.d.getElementById('btn-login')).disabled,
      false,
      'login stays free',
    );
  } finally {
    out.w.close();
  }
});
