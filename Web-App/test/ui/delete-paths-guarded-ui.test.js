/**
 * Every way the web app deletes: restorable steps offer „Rückgängig“ afterwards, irreversible ones ask before
 * (a question or the step-up proof) and send nothing until answered. The list below names each path; it is
 * held against the contract, so a DELETE route the web app may call without a path here is red.
 * Real bundle in jsdom; the handlers run as the dispatcher calls them, with all parts loaded.
 *
 * Counter-checks (planned, verify in test phase):
 *   A  in set-commands.js deleteRestorable() replaced by a bare api('DELETE') → red: “set (gallery)”
 *      (no undo in the toast)
 *   B  in storage-locations.js deleteFinal() replaced by a bare api('DELETE') → red: “storage location”
 *      (deleted before any question)
 *   C  in price-alert-field.js offerAlertUndo() not called → red: “price alert (emptied field)”
 *   D  in settings.js „delete everything“ back to a plain toast → red: “everything (into the trash)”
 *   E  a path removed from PATHS below → red: “every DELETE route of the web app has a path”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

/** The bundle from main.js, plus resolveAction and loadAllParts on window.__del. */
function buildBundle() {
  const esbuild = require(path.join(ROOT, 'node_modules', 'esbuild'));
  const target = path.join(os.tmpdir(), `delete-paths-${process.pid}.js`);
  esbuild.buildSync({
    stdin: {
      contents:
        "import './main.js';\nimport { resolveAction } from './core/registry.js';\n" +
        "import { loadAllParts } from './core/on-demand.js';\n" +
        'window.__del = { resolveAction, loadAllParts };\n',
      resolveDir: path.join(ROOT, 'public', 'js'),
      loader: 'js',
      sourcefile: 'delete-paths-entry.js',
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
const { openUi, view, waitFor, tick } = require('../helpers/ui');
test.after(() => fs.rmSync(BUNDLE_FILE, { force: true }));

const SET = {
  set_number: '21318-1',
  name: 'Tree House',
  theme: 'Ideas',
  year: 2019,
  quantity: 1,
  conditions: ['N'],
  added_at: '2026-11-01T10:00:00Z',
};
const STEP_UP = {
  $status: 400,
  success: false,
  code: 'current_password_required',
  error: 'Passwort',
  step_up: 'password',
};

/**
 * One delete path: the endpoint it reaches, the guard it must have and how it starts.
 * @typedef {{ name: string, path: string, guard: 'undo' | 'confirm' | 'step-up', answer?: object,
 *   reads?: Record<string, unknown>, run: (o: any) => Promise<unknown> | unknown }} DeletePath
 */

/** @param {any} o @param {string} name @param {...unknown} args */
const act = (o, name, ...args) => {
  const fn = o.w.__del.resolveAction(name);
  assert.equal(typeof fn, 'function', `action ${name} not registered`);
  fn.apply(o.d.createElement('button'), args);
};

/** @type {DeletePath[]} */
const PATHS = [
  {
    name: 'set (gallery)',
    path: '/v2/sets/21318-1',
    guard: 'undo',
    answer: { trash: [41] },
    run: o => act(o, 'delSet', '21318-1'),
  },
  {
    name: 'purchase of a set',
    path: '/v2/sets/21318-1/acquisitions/5',
    guard: 'confirm',
    run: o => act(o, 'acqDelete', '21318-1', '5'),
  },
  {
    name: 'purchase of a part',
    path: '/v2/parts/3001/4/acquisitions/6',
    guard: 'confirm',
    run: o => act(o, 'manAcqDelete', 'part', '3001', '4', '6'),
  },
  {
    name: 'purchase of a minifigure',
    path: '/v2/minifigs/fig-001/acquisitions/7',
    guard: 'confirm',
    run: o => act(o, 'manAcqDelete', 'fig', 'fig-001', '0', '7'),
  },
  {
    name: 'manual part',
    path: '/v2/parts/3001/4',
    guard: 'undo',
    answer: { trash: [42] },
    run: o => act(o, 'deleteManualPartStop', '3001', '4', ''),
  },
  {
    name: 'manual minifigure',
    path: '/v2/minifigs/fig-001',
    guard: 'undo',
    answer: { trash: [43] },
    run: o => act(o, 'deleteManualFigStop', 'fig-001', ''),
  },
  {
    name: 'instructions',
    path: '/v2/sets/21318-1/instructions/8',
    guard: 'confirm',
    run: o => act(o, 'delInstr', '21318-1', '8'),
  },
  {
    name: 'price alert (alerts page)',
    path: '/v2/sets/21318-1/alert',
    guard: 'undo',
    reads: {
      '/v2/sets/21318-1/alert': { success: true, alerts: [{ condition: 'N', direction: 'below', threshold: 99 }] },
    },
    run: o => act(o, 'deleteAlert', '21318-1|N', '21318-1'),
  },
  {
    name: 'price alert (emptied field)',
    path: '/v2/sets/21318-1/alert',
    guard: 'undo',
    reads: {
      '/v2/sets': { success: true, sets: [SET], total: 1, themes: [] },
      '/v2/sets/21318-1': { success: true, set: SET },
      '/v2/sets/21318-1/alert': { success: true, alerts: [{ condition: 'N', direction: 'below', threshold: 99 }] },
      '/v2/sets/21318-1/price-history': {
        success: true,
        set_number: '21318-1',
        currency: 'CHF',
        history_new: [],
        history_used: [],
        by_condition: {},
        chart: { labels: [], values: [] },
        bricklink_access: true,
      },
    },
    run: async o => {
      await waitFor(() => o.d.querySelector('#gallery [data-click="openModal"]'));
      o.d.querySelector('#gallery [data-click="openModal"]').click();
      assert.ok(await waitFor(() => o.d.getElementById('m-alert-val')?.value), 'alert field filled');
      const f = o.d.getElementById('m-alert-val');
      f.value = '';
      f.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    },
  },
  {
    name: 'wishlist item',
    path: '/v2/wanted/99999-1/N',
    guard: 'undo',
    run: o => act(o, 'deleteWantedItem', '99999-1|N|1'),
  },
  {
    name: 'storage location',
    path: '/v2/storage/locations/1',
    guard: 'confirm',
    run: o => act(o, 'deleteLocation', '1', 'Regal A'),
  },
  {
    name: 'voucher',
    path: '/v2/vouchers/3',
    guard: 'confirm',
    reads: {
      '/v2/vouchers': {
        success: true,
        vouchers: [{ id: 3, number: '…9012', pin: '•••', amount: 50, currency: 'CHF', has_pdf: false }],
      },
    },
    run: async o => {
      await view(o.w, 'vouchers');
      assert.ok(await waitFor(() => o.d.querySelector('[data-click="deleteVoucher"]')), 'voucher list');
      act(o, 'deleteVoucher', '3');
    },
  },
  {
    name: 'trash entry for good',
    path: '/v2/trash/4',
    guard: 'confirm',
    run: o => act(o, 'deleteFromTrashPermanently', '4'),
  },
  { name: 'empty the trash', path: '/v2/trash', guard: 'step-up', run: o => act(o, 'emptyTrash') },
  {
    name: 'everything (into the trash)',
    path: '/v2/inventory',
    guard: 'step-up',
    answer: { trash: [44, 45] },
    run: o => o.d.getElementById('btn-dall').click(),
  },
  {
    name: 'own account',
    path: '/v2/auth/account',
    guard: 'confirm',
    run: o => o.d.getElementById('btn-account-delete').click(),
  },
  {
    name: 'Brickset queue entry',
    path: '/v2/admin/brickset-queue/21318-1',
    guard: 'confirm',
    run: o => act(o, 'deleteBricksetQueueEntry', o.d.createElement('button'), '21318-1'),
  },
  {
    name: 'jobs of one kind',
    path: '/v2/admin/job-queue/kind/images',
    guard: 'confirm',
    run: o => act(o, 'emptyJobKind', 'images'),
  },
  { name: 'user account (admin)', path: '/v2/auth/users/2', guard: 'confirm', run: o => act(o, 'delUser', '2', 'ben') },
  {
    name: 'announced deletion withdrawn (admin)',
    path: '/v2/auth/users/2/announced',
    guard: 'step-up',
    run: o => act(o, 'withdrawAnnounced', '2', 'ben'),
  },
  {
    name: 'app access',
    path: '/v2/settings/tokens/t1',
    guard: 'confirm',
    run: o => act(o, 'revokeToken', 't1', 'Telefon'),
  },
  {
    name: 'browser session',
    path: '/v2/settings/sessions/s1',
    guard: 'confirm',
    run: o => act(o, 'revokeSession', 's1', 'Firefox'),
  },
  {
    name: 'passkey',
    path: '/v2/auth/passkeys/p1',
    guard: 'confirm',
    run: o => act(o, 'deletePasskey', 'p1', 'Laptop'),
  },
  {
    name: 'second factor of another account (admin)',
    path: '/v2/auth/users/2/second-factor',
    guard: 'confirm',
    run: o => act(o, 'resetSecondFactor', '2', 'ben'),
  },
];

/** The undo button of a toast. @param {any} d */
const undoOffered = d =>
  [...d.querySelectorAll('#toasts .toast-action')].some(b => b.textContent.trim() === 'Rückgängig');

for (const p of PATHS)
  test(`delete path: ${p.name}`, async () => {
    /** @type {string[]} */
    const done = [];
    const deleting = (/** @type {string} */ _url, /** @type {any} */ o) => {
      if (o?.method !== 'DELETE') {
        const read = p.reads?.[p.path];
        return read ?? { success: true };
      }
      const body = o.body ? JSON.parse(o.body) : {};
      if (p.guard === 'step-up' && !body.password && !body.admin_password) return STEP_UP;
      // The confirm paths that also want a proof (account, passkey, admin steps) get it asked too.
      if (
        p.guard === 'confirm' &&
        /\/auth\/(account|passkeys|users)/.test(p.path) &&
        !body.password &&
        !body.admin_password
      )
        return STEP_UP;
      done.push(p.path);
      return { success: true, ...p.answer };
    };
    const o = await openUi({ ...p.reads, [p.path]: deleting });
    try {
      await o.w.__del.loadAllParts();
      await p.run(o);
      /** @type {string[]} */
      const guards = [];
      const confirm = o.d.getElementById('confirm-modal');
      const stepUp = o.d.getElementById('stepup-modal');
      for (let i = 0; i < 300 && !done.length; i++) {
        if (confirm.classList.contains('open')) {
          assert.deepEqual(done, [], 'deleted before the question was answered');
          guards.push('confirm');
          o.d.getElementById('cd-confirm').click();
        } else if (stepUp.classList.contains('open')) {
          assert.deepEqual(done, [], 'deleted before the proof was given');
          guards.push('step-up');
          o.d.getElementById('su-pw').value = 'Geheim-Passwort-1';
          o.d.getElementById('su-confirm').click();
        }
        await tick(10);
      }
      assert.deepEqual(done, [p.path], 'the path reaches its endpoint');
      if (p.guard === 'undo') {
        assert.deepEqual(guards, [], 'a restorable step asks no question');
        assert.ok(await waitFor(() => undoOffered(o.d)), 'no „Rückgängig“ after the delete');
      } else assert.equal(guards[0], p.guard, `guard: ${guards.join(', ') || 'none'}`);
    } finally {
      o.w.close();
    }
  });

test('every DELETE route of the web app has a path', () => {
  require('../helpers/sources').buildDist();
  const { CONTRACT, keyForRequest } = require(path.join(ROOT, 'dist', 'src', 'contract', 'index.js'));
  const web = Object.entries(CONTRACT)
    .filter(([k, r]) => k.startsWith('DELETE ') && (!r.clients || r.clients.includes('web')))
    .map(([k]) => k)
    .sort();
  const covered = [...new Set(PATHS.map(p => keyForRequest('DELETE', `/api${p.path}`)))].sort();
  assert.deepEqual(covered, web);
});
