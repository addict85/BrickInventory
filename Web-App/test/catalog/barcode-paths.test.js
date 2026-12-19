/**
 * Every path of the barcode resolution (src/sets/barcode.ts) and of Rebrickable's set number
 * (src/sets/setNumbers.ts) with a recorded context: catalog rows, aliases and remembered codes in
 * memory, the external sources as answers per path. The real-time behaviour with a running
 * database stays in barcode-lookup-db.test.js.
 *
 * Counter-checks (19.12.2026, each alone, then reverted):
 *   A  fromItemNumber() without the Rebrickable fallback → red “an item number …” (null)
 *   B  rebrickableNumber() decides on more than one plausible hit → red “the set number …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

require('../helpers/sources').buildAndRequire();
const dist = (/** @type {string} */ rel) => require(path.join(__dirname, '..', '..', 'dist', rel));
const { findSetByBarcode } = dist('src/sets/barcode.js');
const { rebrickableNumber, rememberResolution } = dist('src/sets/setNumbers.js');

const RB = (/** @type {string} */ sn, o = {}) => ({
  set_num: sn,
  name: `Set ${sn}`,
  year: 2020,
  num_parts: 100,
  set_img_url: `https://cdn/${sn}.jpg`,
  theme_id: 1,
  ...o,
});

/**
 * @param {Record<string, any>} o  `catalog` set rows by number, `cache` numbers in catalog_cache,
 *   `aliases`, `remembered` codes, `rb` Rebrickable answers by path, `listed` numbers in the CSV
 */
function context(o = {}) {
  /** @type {string[]} */
  const rbAsked = [];
  /** @type {[string, unknown[]][]} */
  const written = [];
  /** @type {Map<string, any>} */
  const slots = new Map();
  const answer = (/** @type {any} */ a) => (typeof a === 'function' ? a() : a);
  return {
    rbAsked,
    written,
    config: { barcodeBudgetMs: o.budget ?? 5000 },
    clock: { date: () => new Date(Date.UTC(2026, 11, 19)) },
    compartments: {
      slot: (/** @type {string} */ n, /** @type {() => any} */ init) => {
        if (!slots.has(n)) slots.set(n, init());
        return slots.get(n);
      },
    },
    db: {
      get: async (/** @type {string} */ sql, /** @type {any[]} */ p) => {
        if (sql.includes('placeholder')) return o.catalog?.[p[0]];
        if (sql.includes('set_aliases')) return o.aliases?.[p[0]] ? { set_number: o.aliases[p[0]] } : undefined;
        if (sql.includes('barcode_sets')) return o.remembered?.[p[0]];
        if (sql.includes('cc.set_number')) {
          const hit = p[0].find((/** @type {string} */ n) => o.cache?.[n] !== undefined);
          return hit ? { set_number: hit, name: o.cache[hit] } : undefined;
        }
        throw new Error(`unexpected query ${sql.slice(0, 60)}`);
      },
      run: async (/** @type {string} */ sql, /** @type {unknown[]} */ p) => {
        written.push([/INSERT INTO (\w+)/.exec(sql)?.[1] ?? '?', p]);
      },
    },
    catalog: {
      rebrickableListed: async (/** @type {string} */ sn) => (o.listed ?? []).includes(sn),
      rememberSetCatalog: async (/** @type {string} */ sn) => {
        written.push(['set_catalog', [sn]]);
      },
      imageWhereMissing: async (/** @type {string} */ sn, /** @type {string} */ url) => {
        written.push(['image', [sn, url]]);
      },
    },
    externalSources: {
      sources: {
        rebrickableJson: async (/** @type {string} */ p) => {
          rbAsked.push(p);
          return answer(o.rb?.[p]) ?? null;
        },
        getRbKey: async () => (o.noKey ? '' : 'key'),
        fetchSet: async (/** @type {string} */ sn) => answer(o.fetchSet?.[sn]) ?? null,
        getSetByEan: async () => answer(o.bsEan) ?? null,
        getSetByBarcode: async () => o.bsItem ?? null,
        productTitle: async () => o.title ?? null,
      },
    },
  };
}

test('a code the catalog knows is answered from it alone', async () => {
  const k = context({
    cache: { '10294-1': 'Titanic' },
    catalog: {
      '10294-1': {
        name: 'Titanic',
        year: 2021,
        pieces: 9090,
        theme: 'Icons',
        minifigs: 0,
        image_url: null,
        image_local: null,
      },
    },
  });
  const hit = await findSetByBarcode(k, ' 10294 ');
  assert.deepEqual(hit, {
    uncertain: false,
    set_number: '10294-1',
    name: 'Titanic',
    year: 2021,
    pieces: 9090,
    theme: 'Icons',
    minifigs: 0,
    image_local: null,
    image_url: null,
    source: 'catalog_cache',
  });
  assert.deepEqual(k.rbAsked, []);
});

test('a renumbered code: the placeholder row is filled from Rebrickable, figures counted', async () => {
  const k = context({
    aliases: { '5010881-1': '6671145-1' },
    catalog: {
      '6671145-1': {
        name: '',
        year: null,
        pieces: null,
        theme: null,
        minifigs: null,
        placeholder: true,
        image_local: null,
      },
    },
    rb: {
      '/lego/sets/6671145-1/': RB('6671145-1', { name: 'Promo' }),
      '/lego/sets/6671145-1/minifigs/?page_size=1': { count: 2, results: [] },
    },
  });
  const hit = await findSetByBarcode(k, '5010881');
  assert.deepEqual(
    [hit.set_number, hit.name, hit.year, hit.pieces, hit.minifigs, hit.image_url, hit.source],
    ['6671145-1', 'Promo', 2020, 100, 2, 'https://cdn/6671145-1.jpg', 'catalog_cache'],
  );
});

test('an item number: Brickset’s item number resolves, else Rebrickable directly; both remembered', async () => {
  const k = context({
    bsItem: {
      set_number: '5010881-1',
      name: 'Brickset Promo',
      year: 2023,
      pieces: 50,
      image_url: 'https://images.brickset.com/p.jpg',
      item_numbers: ['5010881', '6671145'],
    },
    listed: ['6671145-1'],
    rb: { '/lego/sets/6671145-1/': RB('6671145-1', { name: '' }), '/lego/sets/6671145-1/minifigs/?page_size=1': null },
  });
  const hit = await findSetByBarcode(k, '5010881');
  assert.deepEqual(
    [hit.set_number, hit.name, hit.source, hit.minifigs, hit.uncertain],
    ['6671145-1', 'Brickset Promo', 'brickset-item', null, false],
  );
  assert.deepEqual(
    k.written.map(([t]) => t),
    ['set_aliases', 'image', 'set_catalog', 'barcode_sets'],
  );
  assert.deepEqual(k.written.at(-1), ['barcode_sets', ['5010881', '6671145-1', 'brickset-item']]);

  const direct = context({ rb: { '/lego/sets/77777-1/': RB('77777-1') } });
  const d = await findSetByBarcode(direct, '77777');
  assert.deepEqual([d.set_number, d.source], ['77777-1', 'rebrickable-direct']);
  assert.equal(await findSetByBarcode(context(), '88888'), null);
  assert.equal(await findSetByBarcode(context(), 'not a code'), null);
});

test('a remembered code follows its alias', async () => {
  const k = context({
    remembered: { 5702010000011: { set_number: '1-1', source: 'brickset-ean' } },
    aliases: { '1-1': '2-1' },
  });
  const hit = await findSetByBarcode(k, '5702010000011');
  assert.deepEqual(
    [hit.set_number, hit.source, hit.name, hit.year, hit.theme],
    ['2-1', 'brickset-ean', null, null, null],
  );
});

test('an EAN: an exact id wins, a plausible search hit is a guess and not remembered', async () => {
  // A UPC-A (12 digits) is searched as EAN-13 with a leading 0; the id may list either.
  const upc = '702010000028';
  const ean = `0${upc}`;
  const search = `/lego/sets/?search=${ean}&page_size=5`;
  const exact = context({
    rb: {
      [search]: { results: [RB('3-1'), RB('4-1')] },
      '/lego/sets/3-1/': RB('3-1', { external_ids: { LEGO: [] } }),
      '/lego/sets/4-1/': RB('4-1', { external_ids: { EAN: [upc] } }),
    },
  });
  const e = await findSetByBarcode(exact, upc);
  assert.deepEqual([e.set_number, e.source, e.uncertain], ['4-1', 'rebrickable-ean', false]);
  assert.deepEqual(exact.written.at(-1), ['barcode_sets', [ean, '4-1', 'rebrickable-ean']]);
  const guess = context({
    rb: { [search]: { results: [RB('5-1', { year: 2001 }), RB('6-1', { num_parts: 0 }), RB('7-1')] } },
  });
  const g = await findSetByBarcode(guess, ean);
  assert.deepEqual([g.set_number, g.source, g.uncertain], ['7-1', 'rebrickable-search', true]);
  assert.equal(guess.written.filter(([t]) => t === 'barcode_sets').length, 0);
});

test('an EAN only Brickset knows keeps Brickset’s year, theme and pieces', async () => {
  const k = context({
    bsEan: {
      set_number: '9-1',
      name: 'Brickset Name',
      year: 2019,
      theme: 'City',
      pieces: 77,
      image_url: 'https://images.brickset.com/9.jpg',
    },
    listed: ['9-1'],
  });
  const hit = await findSetByBarcode(k, '5702010000035');
  assert.deepEqual(
    [hit.set_number, hit.name, hit.year, hit.theme, hit.pieces, hit.image_url, hit.source],
    ['9-1', 'Brickset Name', 2019, 'City', 77, 'https://images.brickset.com/9.jpg', 'brickset-ean'],
  );
  const failing = context({
    bsEan: () => {
      throw new Error('brickset down');
    },
  });
  assert.equal(await findSetByBarcode(failing, '5702010000042'), null);
});

test('a retailer title: a candidate the catalog knows, else the first one as a guess', async () => {
  const known = context({ title: 'LEGO Icons 10294 Titanic, 9090 Teile', cache: { '10294-1': 'Titanic' } });
  const k = await findSetByBarcode(known, '5702010000059');
  assert.deepEqual(
    [k.set_number, k.name, k.source, k.uncertain],
    ['10294-1', 'LEGO Icons 10294 Titanic, 9090 Teile', 'upcitemdb', true],
  );
  const unknown = await findSetByBarcode(context({ title: 'LEGO 42115 Lamborghini' }), '5702010000066');
  assert.deepEqual([unknown.set_number, unknown.source], ['42115-1', 'upcitemdb']);
  assert.equal(await findSetByBarcode(context({ title: 'LEGO bucket of bricks' }), '5702010000073'), null);
});

test('a slow lookup ends at the budget; a second scan joins the running one', async () => {
  let release = () => {};
  const k = context({
    budget: 30,
    rb: { '/lego/sets/12345-1/': () => new Promise(r => (release = () => r(RB('12345-1')))) },
  });
  const first = findSetByBarcode(k, '12345');
  const second = findSetByBarcode(k, '12345');
  await assert.rejects(first, { code: 'barcode_sources_slow' });
  await assert.rejects(second, { code: 'barcode_sources_slow' });
  assert.equal(k.rbAsked.length, 1);
  release();
});

test('the set number: known, disrupted, Brickset item numbers, one or several plausible search hits', async () => {
  assert.equal((await rebrickableNumber(context({ listed: ['1-1'] }), '1', null)).via, 'known');
  const fetched = await rebrickableNumber(context({ fetchSet: { '1-1': RB('1-1') } }), '1-1', null);
  assert.deepEqual([fetched.via, fetched.rb?.set_num], ['known', '1-1']);
  assert.equal((await rebrickableNumber(context({ noKey: true }), '1-1', null)).disrupted, true);
  const down = context({
    fetchSet: {
      '1-1': () => {
        throw new Error('down');
      },
    },
  });
  assert.equal((await rebrickableNumber(down, '1-1', null)).disrupted, true);
  assert.deepEqual(await rebrickableNumber(context(), '1-1', null), {
    set_number: '1-1',
    alias: null,
    via: 'kept',
    disrupted: false,
    ambiguous: false,
    rb: null,
    bs: null,
  });
  // An item number whose lookup is disrupted decides nothing.
  const itemDown = context({
    fetchSet: {
      '2-1': () => {
        throw new Error('down');
      },
    },
  });
  /** @type {any} */
  const bs = { name: 'Castle', year: 2020, pieces: 100, image_url: null, item_numbers: ['1', '2'] };
  assert.equal((await rebrickableNumber(itemDown, '1-1', async () => bs)).disrupted, true);

  const search = '/lego/sets/?search=1&page_size=20';
  const one = context({
    rb: {
      [search]: {
        results: [RB('1-1'), RB('11-1', { year: 2021 }), RB('12-1', { num_parts: 5 }), RB('13-1', { year: 2015 })],
      },
    },
  });
  const r = await rebrickableNumber(one, '1-1', { ...bs, item_numbers: undefined });
  assert.deepEqual([r.set_number, r.alias, r.via], ['11-1', '1-1', 'rebrickable_search']);
  const byName = context({ rb: { [search]: { results: [RB('14-1', { name: 'CASTLE!', num_parts: null })] } } });
  assert.equal((await rebrickableNumber(byName, '1-1', { ...bs, pieces: null, item_numbers: [] })).set_number, '14-1');
  const several = context({ rb: { [search]: { results: [RB('15-1'), RB('16-1')] } } });
  const s = await rebrickableNumber(several, '1-1', { ...bs, item_numbers: [] });
  assert.deepEqual([s.set_number, s.ambiguous], ['1-1', true]);
  const noYear = context({ rb: { [search]: { results: [RB('17-1')] } } });
  assert.equal((await rebrickableNumber(noYear, '1-1', { ...bs, year: null, item_numbers: [] })).via, 'kept');
});

test('a resolution is remembered only when it moved the number', async () => {
  const k = context();
  /** @type {any} */
  const base = { alias: '1-1', disrupted: false, ambiguous: false, bs: null, rb: null };
  await rememberResolution(k, { ...base, set_number: '1-1', via: 'kept' });
  await rememberResolution(k, { ...base, set_number: '2-1', alias: null, via: 'brickset_item' });
  assert.deepEqual(k.written, []);
  await rememberResolution(k, {
    ...base,
    set_number: '2-1',
    via: 'rebrickable_search',
    rb: RB('2-1', { set_img_url: '', theme_id: null }),
    bs: { name: null, year: null, pieces: null, image_url: null },
  });
  assert.deepEqual(k.written, [
    ['set_aliases', ['1-1', '2-1', 'rebrickable_search']],
    ['set_catalog', ['2-1']],
  ]);
});
