/**
 * The build list over several sets (views/partslist/build-list.js, build-list-export.js) on the real
 * bundle in jsdom: shared parts and figures add up across sets, gaps in the catalog's rows get
 * stand-ins, a set whose lists cannot be read is counted as an error, and the exports' rarer ends —
 * nothing missing, a blocked tab, a figure without parts list, more than five parts without colour,
 * a refused or unnamed PDF job.
 *
 * Counter-checks (19.12.2026, each alone, bundle rebuilt):
 *   A  in plAddSetParts() the `combined[key]` branch removed (each row overwrites) → red: “shared parts
 *      and figures add up across sets”
 *   D  in plRenderTable() the error state replaced by the plain empty one → red: “a set whose lists …”
 *
 * Counter-checks (19.12.2026, intended):
 *   B  plAddSetFigs() without the duplicate branch → red: same test (figure counted once)
 *   C  in plGenerate() the failed list not counted (`errors++` removed) → red: “a set whose lists cannot
 *      be read …”
 *   E  in plExportBricklink() the `!missing.length` early end removed → red: “nothing missing …”
 *   F  in deliverWantedXml() the download fallback removed → red: “a blocked tab …”
 *   G  in resolveMinifigs() the whole-figure fallback removed → red: “a figure without parts list …”
 *   H  in plExportPdf() the `!startResp.ok` check removed → red: “a refused or unnamed PDF job is reported”
 *   I  plAddSet() without the empty-field check → red: “an empty field says what to enter”
 *   L  (02.01.2027) plAddSetParts() answering 'error' for every failure → red: “an empty list names its cause …”
 *   M  (02.01.2027) loadFailed() without clearing pl-status → red: “a set opened without connection …”
 *   K  in plExportBricklink() the toast without the `exportable.length` check → red: “only parts without …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor, tick, SIGNED_IN } = require('../helpers/ui');

const text = (/** @type {Element | null} */ el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
const part = (/** @type {string} */ number, /** @type {object} */ o = {}) => ({
  part_number: number,
  part_name: `Part ${number}`,
  color_id: 4,
  color_name: 'Red',
  color_hex: 'C91A09',
  total_quantity: 2,
  ...o,
});
const FIG = { fig_number: 'fig-000001', fig_name: 'Captain', quantity: 1 };

/** @param {Record<string, unknown>} [extra] */
const answers = (extra = {}) => ({
  '/v2/sets/info/10294-1': { success: true, name: 'Titanic', in_catalog: true },
  '/v2/sets/info/10295-1': { success: true, name: 'Porsche', in_catalog: true },
  '/v2/sets/info/10296-1': { success: true, name: 'Broken', in_catalog: true },
  '/v2/sets/10294-1/parts-list': {
    success: true,
    parts: [part('3001'), part('3023', { part_name: null, color_name: null, color_id: 0, color_hex: null })],
  },
  '/v2/sets/10295-1/parts-list': { success: true, parts: [part('3001', { total_quantity: 3 })] },
  '/v2/sets/10296-1/parts-list': { $status: 502, success: false, error: 'Katalog weg', code: 'upstream' },
  '/v2/sets/10294-1/minifigs-list': { success: true, figs: [FIG] },
  '/v2/sets/10295-1/minifigs-list': {
    success: true,
    figs: [FIG, { fig_number: 'fig-000777', fig_name: null, quantity: 0 }],
  },
  '/v2/sets/10296-1/minifigs-list': { $status: 502, success: false, error: 'Katalog weg', code: 'upstream' },
  '/v2/parts/bl-color-map': { success: true, map: { 4: 5 } },
  ...extra,
});

/** @param {import('../helpers/ui').Ui} o @param {string} numbers */
async function add(o, numbers) {
  o.d.getElementById('pl-setnr').value = numbers;
  o.d.getElementById('pl-setnr').dispatchEvent(new o.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.ok(await waitFor(() => / aus \d+ Set/.test(text(o.d.getElementById('pl-status'))), 3000), 'no list');
}
/** @param {Record<string, unknown>} [extra] */
async function list(extra) {
  const o = await openUi(answers(extra));
  await switchTab(o.w, 'partslist');
  return o;
}
const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => text(d.getElementById('toasts'));

test('an empty field says what to enter', async () => {
  const o = await list();
  try {
    o.d.getElementById('btn-pl-add').click();
    await tick(20);
    const error = o.d.getElementById('pl-setnr-error');
    assert.ok(error && !error.hidden && error.textContent.trim(), 'no hint at the field');
    assert.equal(o.calls.filter(c => c.url.includes('parts-list')).length, 0);
  } finally {
    o.w.close();
  }
});

test('shared parts and figures add up across sets', async () => {
  const o = await list();
  try {
    await add(o, '10294, 10295');
    const field = (/** @type {string} */ p) => o.d.querySelector(`#pl-result .pl-have-input[data-part="${p}"]`);
    assert.equal(field('3001').dataset.need, '5', '2 + 3 red bricks');
    assert.equal(field('fig-000001').dataset.need, '2', 'the captain twice');
    assert.equal(field('fig-000001').dataset.type, 'M');
    assert.equal(field('fig-000777').dataset.need, '1', 'a figure without quantity counts once');
    assert.equal(field('3023').dataset.rbColor, '0');
    assert.match(text(o.d.getElementById('pl-result')), /fig-000777/, 'a figure without name shows its number');
    assert.match(text(o.d.getElementById('pl-status')), /aus 2 Sets/);
  } finally {
    o.w.close();
  }
});

test('a set whose lists cannot be read is counted as an error', async () => {
  const o = await list();
  try {
    await add(o, '10294, 10296');
    assert.match(text(o.d.getElementById('pl-status')), /1 Fehler/);
    o.d.querySelector('#pl-sets .pl-chip:first-child [data-click="plRemoveSet"]').click();
    assert.ok(
      await waitFor(() => /konnte nicht geladen werden/.test(text(o.d.getElementById('pl-result'))), 3000),
      text(o.d.getElementById('pl-result')),
    );
  } finally {
    o.w.close();
  }
});

test('an empty list names its cause and the way out', async () => {
  const offline = () => {
    throw new TypeError('Failed to fetch');
  };
  const noKey = {
    success: true,
    parts: /** @type {unknown[]} */ ([]),
    source: 'quelle_gestoert',
    error: 'no key',
    code: 'rebrickable_key_missing',
  };
  const member = {
    '/v2/auth/me': { ...SIGNED_IN['/v2/auth/me'], user: { ...SIGNED_IN['/v2/auth/me'].user, is_admin: false } },
  };
  /** @type {[string, Record<string, unknown>, RegExp, string | undefined][]} */
  const cases = [
    ['no key, administrator', { '/v2/sets/10296-1/parts-list': noKey }, /kein Rebrickable-Schlüssel/, 'openRbHint'],
    ['no key, member', { '/v2/sets/10296-1/parts-list': noKey, ...member }, /Bitte den Administrator/, undefined],
    ['offline', { '/v2/sets/10296-1/parts-list': offline }, /Keine Verbindung zum Server/, 'plGenerate'],
    ['server error', {}, /Rebrickable gerade nicht antwortet/, 'plGenerate'],
  ];
  for (const [name, extra, reason, way] of cases) {
    const o = await list(extra);
    try {
      await add(o, '10296');
      const result = o.d.getElementById('pl-result');
      assert.match(text(result), reason, name);
      assert.equal(result.querySelector('button')?.dataset.click, way, name);
      // What the page loads by itself once the connection is back (connection.js).
      assert.equal(!!result.querySelector('.error-state [data-reading]'), name === 'offline', name);
    } finally {
      o.w.close();
    }
  }
});

test('a set opened without connection says so and no longer claims to load', async () => {
  const o = await openUi(
    answers({
      '/v2/sets/10294-1/missing-parts': () => {
        throw new TypeError('Failed to fetch');
      },
    }),
    { url: 'http://localhost/#/bauliste?set=10294-1' },
  );
  try {
    const result = () => text(o.d.getElementById('pl-result'));
    assert.ok(await waitFor(() => /Keine Verbindung zum Server/.test(result())), result());
    assert.equal(text(o.d.getElementById('pl-status')), '');
  } finally {
    o.w.close();
  }
});

test('nothing missing exports nothing; a blocked tab downloads instead', async () => {
  const o = await list();
  try {
    /** @type {string[]} */
    const saved = [];
    o.w.URL.createObjectURL = () => 'blob:x';
    o.w.URL.revokeObjectURL = () => {};
    o.w.open = () => /** @type {null} */ (null);
    o.w.HTMLAnchorElement.prototype.click = function () {
      if (this.download) saved.push(this.download);
    };
    await add(o, '10295');
    for (const f of o.d.querySelectorAll('#pl-result .pl-have-input')) f.value = f.dataset.need;
    o.d.getElementById('btn-pl-bl').click();
    assert.ok(await waitFor(() => /Keine fehlenden Teile/.test(toasts(o.d))), toasts(o.d));
    assert.deepEqual(saved, []);
    o.d.querySelector('#pl-result .pl-have-input[data-part="3001"]').value = '0';
    o.d.getElementById('btn-pl-bl').click();
    assert.ok(await waitFor(() => saved.length === 1), 'downloaded when the tab is blocked');
    assert.deepEqual(saved, ['bricklink-wanted.xml']);
  } finally {
    o.w.close();
  }
});

test('a figure without parts list goes whole; more than five parts without colour are cut', async () => {
  const many = Array.from({ length: 7 }, (_, i) => part(`99${i}`, { color_id: 77, color_name: i % 2 ? 'Odd' : null }));
  const o = await list({
    '/v2/sets/10294-1/parts-list': { success: true, parts: many },
    '/v2/minifigs/fig-000001/parts': { $status: 404, success: false, error: 'keine', code: 'not_found' },
  });
  try {
    /** @type {Blob[]} */
    const blobs = [];
    o.w.URL.createObjectURL = (/** @type {Blob} */ b) => {
      blobs.push(b);
      return 'blob:x';
    };
    o.w.URL.revokeObjectURL = () => {};
    o.w.open = () => ({});
    await add(o, '10294');
    o.d.getElementById('btn-pl-bl').click();
    assert.ok(await waitFor(() => blobs.length === 1), 'no XML');
    const xml = await blobs[0].text();
    assert.match(xml, /<ITEMTYPE>M<\/ITEMTYPE><ITEMID>fig-000001<\/ITEMID>|fig-000001/);
    assert.ok(await waitFor(() => / …/.test(toasts(o.d))), toasts(o.d));
    assert.match(toasts(o.d), /991 \(Odd\)/);
    assert.match(toasts(o.d), /990[,)]|990 /);
  } finally {
    o.w.close();
  }
});

test('only parts without a BrickLink colour: named, and no success is claimed', async () => {
  const o = await list({
    '/v2/sets/10294-1/parts-list': { success: true, parts: [part('990', { color_id: 77, color_name: 'Odd' })] },
    '/v2/sets/10294-1/minifigs-list': { success: true, figs: [] },
  });
  try {
    let opened = 0;
    o.w.open = () => {
      opened++;
      return {};
    };
    await add(o, '10294');
    o.d.getElementById('btn-pl-bl').click();
    assert.ok(await waitFor(() => /990 \(Odd\)/.test(toasts(o.d))), toasts(o.d));
    assert.doesNotMatch(toasts(o.d), /exportiert/);
    assert.equal(opened, 0, 'an empty list is handed out');
  } finally {
    o.w.close();
  }
});

test('a refused or unnamed PDF job is reported', async () => {
  for (const [answer, expected] of /** @type {const} */ ([
    [{ $status: 503, success: false, error: 'busy', code: 'busy' }, /HTTP 503/],
    [{ success: true }, /Auftrags|Job|Auftrag/],
  ])) {
    const o = await list({ '/v2/sets/partslist-pdf': answer });
    try {
      await add(o, '10295');
      o.d.getElementById('btn-pl-pdf').click();
      assert.ok(await waitFor(() => expected.test(toasts(o.d))), toasts(o.d));
      assert.equal(o.d.getElementById('btn-pl-pdf').disabled, false);
    } finally {
      o.w.close();
    }
  }
});
