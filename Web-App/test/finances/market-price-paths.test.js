/**
 * Market prices of parts and figures (src/finances/marketPrice.ts with piecePrices.ts and
 * blLookup.ts under it) against a recorded context: BrickLink answers per path, a price cache in
 * memory, the colour chart and the number mapping.
 *
 * Counter-checks (19.12.2026, each alone, then reverted):
 *   A  partState() ignores `any_used` → red “the condition of a part …” (N instead of U)
 *   B  queryPriceGuide() without the stock fallback → red “a part price …” (no price)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

require('../helpers/sources').buildAndRequire();
const dist = (/** @type {string} */ rel) => require(path.join(__dirname, '..', '..', 'dist', rel));
const mp = dist('src/finances/marketPrice.js');
const { NO_COLOR } = dist('src/contract/input.js');
const { preloadPartPrices, preloadMinifigPrices, fetchPartPrice } = dist('src/finances/calculation/piecePrices.js');

const NOW = Date.UTC(2026, 11, 19, 3);

/**
 * @param {Record<string, any>} o  `answers[path|guide|cond]` BrickLink's answer, `colors` the chart,
 *   `numbers` RB→BL, `cache` price rows by key
 */
function context(o = {}) {
  /** @type {string[]} */
  const asked = [];
  /** @type {string[]} */
  const written = [];
  /** @type {Map<string, any>} */
  const slots = new Map();
  const cache = new Map(Object.entries(o.cache ?? {}));
  const now = { t: NOW };
  return {
    asked,
    written,
    now,
    clock: { now: () => now.t },
    compartments: {
      slot: (/** @type {string} */ name, /** @type {() => any} */ init) => {
        if (!slots.has(name)) slots.set(name, init());
        return slots.get(name);
      },
    },
    settings: {
      userValue: async () => 'CHF',
      globalSetting: async (/** @type {string} */ key) => (key === 'price_service' ? 'bricklink' : 24),
      globalValue: async () => '',
      userDefaultCondition: async () => 'N',
    },
    externalSources: {
      quotaFree: async () => ({ allowed: o.quota !== 0 }),
      sources: {
        bricklinkRequest: async (/** @type {string} */ _m, /** @type {string} */ p, /** @type {any} */ q) => {
          const key = `${p}|${q.guide_type}|${q.new_or_used}`;
          asked.push(key + (q.color_id ? `|c${q.color_id}` : ''));
          const a = o.answers?.[key];
          if (a instanceof Error) throw a;
          return a ?? { avg_price: '0' };
        },
      },
    },
    bricklink: {
      blColorChart: async () => {
        if (o.colors instanceof Error) throw o.colors;
        return new Map(o.colors ?? [[5, 6]]);
      },
      blFetchNumber: async (/** @type {string} */ _k, /** @type {string} */ n, /** @type {number} */ account) =>
        account ? (o.own?.[n] ?? null) : (o.numbers?.[n] ?? null),
      blFetchNumbers: async (/** @type {string} */ _k, /** @type {string[]} */ ns) =>
        ns.filter(n => o.numbers?.[n]).map(n => [n, o.numbers[n]]),
    },
    priceCache: {
      partPriceFresh: async (/** @type {string} */ n, /** @type {number} */ f, /** @type {string} */ c) =>
        cache.get(`${n}|${f}|${c}`) ?? null,
      minifigPriceFresh: async (/** @type {string} */ n, /** @type {string} */ c) => cache.get(`${n}|${c}`) ?? null,
      rememberPartPrice: async (
        /** @type {string} */ n,
        /** @type {number} */ f,
        /** @type {string} */ c,
        /** @type {string} */ _cur,
        /** @type {number} */ avg,
      ) => {
        written.push(`part ${n}|${f}|${c}=${avg}`);
      },
      rememberPartHistory: async () => {
        throw new Error('history full');
      },
      rememberMinifigPrice: async (
        /** @type {string} */ n,
        /** @type {string} */ c,
        /** @type {string} */ _cur,
        /** @type {number} */ avg,
      ) => {
        written.push(`fig ${n}|${c}=${avg}`);
      },
      rememberMinifigHistory: async () => {},
      partsPricesLatest: async (/** @type {string[]} */ ns, /** @type {number[]} */ cs) =>
        ns.map((n, i) => ({ part_number: n, color_id: cs[i], condition: 'N', avg_price: '1' })),
      minifigsPricesLatest: async (/** @type {string[]} */ ns) =>
        ns.map(n => ({ fig_number: n, condition: 'U', avg_price: '2' })),
    },
    holdings: {
      partEntryState: o.partEntryState ?? (async () => /** @type {any} */ (null)),
      minifigEntryState: o.minifigEntryState ?? (async () => /** @type {any} */ (null)),
    },
    marketPrices: {
      minifigsPricesFromCache: async () => o.figRows ?? [],
      partsPricesFromCache: async () => o.partRows ?? [],
      estimatedMinifigsPrice: async () => o.estimated ?? null,
      setPriceFromCache: async (/** @type {string} */ _sn, /** @type {string} */ c) =>
        c === 'U' ? { market_price: 42 } : null,
    },
    catalog: { minifigParts: async () => o.figParts ?? [] },
    transact: async (/** @type {Function} */ f) => {
      if (o.transactFails) throw new Error('tx failed');
      return f({
        marketPrices: {
          rememberEstimatedMinifigsPrice: async (
            /** @type {string} */ n,
            /** @type {string} */ c,
            /** @type {string} */ _cur,
            /** @type {number} */ total,
            /** @type {number} */ cov,
          ) => {
            written.push(`estimate ${n}|${c}=${total}@${cov}`);
          },
          rememberEstimatedMinifigsHistory: async () => {},
        },
      });
    },
  };
}

test('the condition of a part: U for one used acquisition, otherwise the default', async () => {
  assert.equal(
    await mp.partState(context({ partEntryState: async () => ({ cnt: 2, any_used: 1 }) }), 1, '3001', 5),
    'U',
  );
  assert.equal(
    await mp.partState(context({ partEntryState: async () => ({ cnt: 2, any_used: 0 }) }), 1, '3001', 5),
    'N',
  );
  assert.equal(await mp.partState(context({ partEntryState: async () => ({ cnt: 0 }) }), 1, '3001', 5), 'N');
  const broken = context({
    partEntryState: async () => {
      throw new Error('db down');
    },
  });
  assert.equal(await mp.partState(broken, 1, '3001', 5), 'N');
});

test('cached prices for lists: both spellings, the other condition as fallback, nothing fetched', async () => {
  const figs = await mp.marketPricesFromCacheForMinifigs(
    context({
      figRows: [
        { fig_number: 'sw0001', condition: 'U', avg_price: '3' },
        { fig_number: 'fig-1', condition: 'N', avg_price: '5' },
        { fig_number: 'sw0002', condition: 'N', avg_price: '0' },
      ],
    }),
    [
      { fig_number: 'fig-1', bl_fig_number: 'sw0001', condition: 'U' },
      { fig_number: 'fig-2', bl_fig_number: 'sw0001', condition: 'N' },
      { fig_number: 'fig-3', bl_fig_number: 'sw0002' },
      { fig_number: null, bl_fig_number: 'sw0001' },
    ],
    1,
  );
  assert.deepEqual(
    [...figs],
    [
      ['fig-1', 5],
      ['fig-2', 3],
    ],
  );
  assert.equal((await mp.marketPricesFromCacheForMinifigs(context(), [], 1)).size, 0);
  assert.equal((await mp.marketPricesFromCacheForMinifigs(context(), [{ fig_number: '' }], 1)).size, 0);

  const k = context({
    numbers: { 3001: '3001b' },
    partRows: [
      { part_number: '3001b', color_id: 6, condition: 'N', avg_price: '0.2' },
      { part_number: '3002', color_id: 0, condition: 'U', avg_price: '0.3' },
    ],
  });
  const parts = await mp.marketPricesFromCacheForParts(
    k,
    [
      { part_number: '3001', color_id: 5, condition: 'U' },
      { part_number: '3001', color_id: 5, condition: 'N' },
      { part_number: '3002', color_id: null },
      { part_number: '', bl_part_number: '' },
      { part_number: '3003', color_id: 1 },
    ],
    1,
  );
  assert.deepEqual(
    [...parts],
    [
      ['3001|5', 0.2],
      [`3002|${NO_COLOR}`, 0.3],
    ],
  );
  assert.equal((await mp.marketPricesFromCacheForParts(context(), [], 1)).size, 0);
  assert.equal((await mp.marketPricesFromCacheForParts(context(), [{ part_number: '' }], 1)).size, 0);
});

test('a part price: sold first, offers as fallback, the other condition named as origin', async () => {
  // With the account, its own mapping applies (marketPriceWithOrigin passes it).
  const k = context({
    own: { 3001: '3001b' },
    answers: {
      '/items/part/3001b/price|sold|N': { avg_price: '0' },
      '/items/part/3001b/price|stock|N': { avg_price: '0.15' },
    },
  });
  assert.deepEqual(await mp.marketPriceWithOrigin(k, '3001', 5, 1, 'N'), { price: 0.15, fromState: null });
  assert.deepEqual(k.asked, ['/items/part/3001b/price|sold|N|c6', '/items/part/3001b/price|stock|N|c6']);
  assert.deepEqual(k.written, ['part 3001b|6|N=0.15']);
  const fallback = context({
    answers: { '/items/part/3002/price|sold|N': { avg_price: '0.4' } },
    partEntryState: async () => ({ cnt: 1, any_used: 1 }),
  });
  assert.deepEqual(await mp.marketPriceWithOrigin(fallback, '3002', NO_COLOR, 1), { price: 0.4, fromState: 'N' });
  assert.equal(await mp.currentPartMarketPrice(context(), '3003', 7, 1, 'U'), null);
  // An own mapping of the account wins over the shared one.
  const own = context({ own: { 3004: '3004x' }, answers: { '/items/part/3004x/price|sold|U': { avg_price: 1 } } });
  assert.equal((await fetchPartPrice(own, '3004', 0, 'U', 'CHF', 24, null, 1)).avg_price, 1);
});

test('an unreadable colour chart gives no price instead of another part’s; a full chart is remembered', async () => {
  const k = context({ colors: new Error('chart down') });
  assert.deepEqual(await mp.marketPriceWithOrigin(k, '3001', 5, 1, 'N'), { price: null, fromState: null });
  assert.deepEqual(k.asked, []);
  const empty = context({ colors: [] });
  assert.equal((await preloadPartPrices(empty, [{ partNumber: '3001', rbColorId: 5 }], 'CHF')).size, 1);
  const chart = context({ numbers: { 3001: '3001b' } });
  const stock = await preloadPartPrices(
    chart,
    [
      { partNumber: '3001', rbColorId: 5 },
      { partNumber: '3002', rbColorId: NO_COLOR },
    ],
    'CHF',
  );
  assert.deepEqual([...stock.keys()], ['3001b|6|N', '3002|0|N']);
  assert.equal((await fetchPartPrice(chart, '3001', 5, 'N', 'CHF', 24, stock)).avg_price, 1);
  assert.equal(
    (await preloadPartPrices(context({ colors: new Error('x') }), [{ partNumber: '1', rbColorId: 2 }], 'CHF')).size,
    0,
  );
  assert.deepEqual([...(await preloadMinifigPrices(chart, ['sw1', 'sw1'], 'CHF')).keys()], ['sw1|U']);
  assert.equal((await preloadMinifigPrices(chart, [], 'CHF')).size, 0);
  // Remembered for ten minutes, then asked again.
  let loads = 0;
  chart.bricklink.blColorChart = async () => {
    loads++;
    return new Map([[5, 6]]);
  };
  await mp.marketPricesFromCacheForParts(chart, [{ part_number: '9', color_id: 9 }], 1);
  chart.now.t += 11 * 60_000;
  await mp.marketPricesFromCacheForParts(chart, [{ part_number: '9', color_id: 8 }], 1);
  assert.equal(loads, 1);
});

test('a figure price: BrickLink number first, asked once if both are equal, else the estimate', async () => {
  const k = context({ answers: { '/items/minifig/sw0001/price|sold|U': { avg_price: '7' } } });
  assert.deepEqual(await mp.figMarketPriceWithOrigin(k, 'fig-1', 1, 'sw0001', 'U'), {
    price: 7,
    fromState: null,
    estimated: false,
  });
  const fallback = context({
    answers: { '/items/minifig/fig-2/price|sold|N': { avg_price: '4' } },
    minifigEntryState: async () => ({ cnt: 1, any_used: 2 }),
  });
  assert.deepEqual(await mp.figMarketPriceWithOrigin(fallback, 'fig-2', 1, null), {
    price: 4,
    fromState: 'N',
    estimated: false,
  });
  const same = context({ estimated: { market_price: 9, coverage: 0.5 } });
  assert.deepEqual(await mp.figMarketPriceWithOrigin(same, 'sw9', 1, 'sw9', 'N'), {
    price: 9,
    fromState: null,
    estimated: true,
    coverage: 0.5,
  });
  assert.equal(same.asked.filter(a => a.includes('|sold|')).length, 2);
  const broken = context({
    minifigEntryState: async () => {
      throw new Error('db down');
    },
  });
  assert.equal(await mp.currentMinifigMarketPrice(broken, 'fig-3', 1), null);
});

test('a figure estimate from its parts: coverage of the priced ones, written once, failures tolerated', async () => {
  const k = context({
    figParts: [
      { part_num: '3001', color_id: 5, quantity: 2 },
      { part_num: '3002', bl_part_num: '3002b', color_id: null, quantity: 0 },
      { part_num: '3003', color_id: 1 },
    ],
    answers: {
      '/items/part/3001/price|sold|U': { avg_price: '1.5' },
      '/items/part/3002b/price|sold|U': { avg_price: '0.5' },
      '/items/part/3003/price|sold|U': new Error('timeout'),
      '/items/part/3003/price|sold|N': new Error('timeout'),
    },
  });
  assert.deepEqual(await mp.estimateMinifigsPrice(k, 'fig-9', 1), { price: 3.5, coverage: 0.667 });
  assert.ok(k.written.includes('estimate fig-9|U=3.5@0.667'), k.written.join());
  assert.deepEqual(await mp.estimateMinifigsPrice(context({ estimated: { market_price: 2 } }), 'f', 1, 'N'), {
    price: 2,
    coverage: null,
  });
  assert.equal(await mp.estimateMinifigsPrice(context(), 'f', 1), null);
  assert.equal(await mp.estimateMinifigsPrice(context({ figParts: [{ part_num: '1', color_id: 0 }] }), 'f', 1), null);
  const tx = context({
    transactFails: true,
    figParts: [{ part_num: '1', color_id: 0 }],
    answers: { '/items/part/1/price|sold|U': { avg_price: 1 } },
  });
  assert.equal(await mp.estimateMinifigsPrice(tx, 'f', 1), null);
  const limited = context({ quota: 0, figParts: [{ part_num: '1', color_id: 0 }] });
  assert.equal(await mp.estimateMinifigsPrice(limited, 'f', 1), null);
});

test('a set’s market price with an explicit condition reads the cache in that condition', async () => {
  const k = context();
  assert.equal(await mp.currentMarketPrice(k, '10294-1', 1, 'U'), 42);
  assert.equal(await mp.currentMarketPrice(k, '10294-1', 1, 'N'), null);
});
