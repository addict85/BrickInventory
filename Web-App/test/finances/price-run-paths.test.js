/**
 * The nightly price run and the price layer under it (src/finances/priceRun.ts,
 * src/finances/calculation/prices.ts) with a recorded context: an in-memory price cache, a
 * BrickLink that answers per set, and a lock that is free, taken or broken.
 *
 * Counter-checks (19.12.2026, each alone, then reverted):
 *   A  fetchAndCachePrice() without the fallback after a zero answer → red “a full run …” (no U fetch)
 *   B  runPriceRefresh() without the JobMove on a taken lock → red “a lock held elsewhere …”
 *   C  (26.12.2026) afterRun() not reporting the missing steps → red “a full run …” (no „ohne Tagesstand“)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

require('../helpers/sources').buildAndRequire();
const dist = (/** @type {string} */ rel) => require(path.join(__dirname, '..', '..', 'dist', rel));
const { runPriceRefresh, fetchPriceForSet, fetchAndCachePrice, conditionsNeededFor } = dist('src/finances/priceRun.js');
const prices = dist('src/finances/calculation/prices.js');
const { BricklinkNotReachable } = dist('clients/bricklink.js');
const { JobMove } = dist('src/jobQueue/index.js');

const NOW = Date.UTC(2026, 11, 19, 3);
const HOUR = 3_600_000;

/**
 * A finances context in memory. `guide(sn, c)` is BrickLink's answer (throw for an error);
 * `cache` holds rows by "sn|c"; `places` the inventory per account.
 * @param {Record<string, any>} o
 */
function context(o = {}) {
  /** @type {Map<string, any>} */
  const cache = new Map(Object.entries(o.cache ?? {}));
  const seen = {
    /** @type {string[]} */ asked: [],
    /** @type {string[]} */ history: [],
    /** @type {any[]} */ progress: [],
    /** @type {Record<string, string>} */ state: {},
    released: 0,
    /** @type {string[]} */ alertsRead: [],
  };
  let quota = o.quota ?? Infinity;
  const k = {
    seen,
    cache,
    clock: { now: () => NOW, date: () => new Date(NOW) },
    db: {
      all: async (/** @type {string} */ _sql, /** @type {unknown[]} */ params) => {
        seen.alertsRead.push(String(params?.[0]));
        return /** @type {any[]} */ ([]);
      },
      pool: {
        connect: async () => {
          if (o.lock === 'broken') throw new Error('pool exhausted');
          return {
            query: async (/** @type {string} */ sql) => {
              if (sql.includes('unlock')) seen.released++;
              return { rows: [{ ok: o.lock !== 'taken' }] };
            },
            release: () => {},
          };
        },
      },
    },
    settings: {
      globalValue: async () => (o.noKey ? '' : 'consumer'),
      globalSetting: async (/** @type {string} */ key) => (key === 'price_service' ? 'bricklink' : 24),
      userValue: async () => 'CHF',
    },
    bricklink: {
      catalogEntry: async (/** @type {string} */ sn) =>
        sn.startsWith('9') ? { is_gear: true, bl_type: 'NONE', fetched_at: new Date(NOW - HOUR) } : null,
      priceGuide: async (/** @type {string} */ sn, /** @type {string} */ c) => {
        seen.asked.push(`${sn}|${c}`);
        return o.guide
          ? o.guide(sn, c)
          : { avg_price: '10.00', qty_avg_price: '9.00', min_price: '5', max_price: '20' };
      },
    },
    externalSources: { quotaFree: async () => ({ allowed: quota-- > 0 }) },
    priceCache: {
      setPriceFresh: async (/** @type {string} */ sn, /** @type {string} */ c) => cache.get(`${sn}|${c}`) ?? null,
    },
    transact: async (/** @type {Function} */ f) =>
      f({
        priceCache: {
          rememberSetPrice: async (
            /** @type {string} */ sn,
            /** @type {string} */ c,
            /** @type {string} */ _cur,
            /** @type {any} */ p,
          ) => {
            cache.set(`${sn}|${c}`, { avg_price: p.avg, qty_avg_price: p.qavg, fetched_at: new Date(NOW) });
          },
          rememberSetHistory: async (/** @type {string} */ sn, /** @type {string} */ c) => {
            seen.history.push(`${sn}|${c}`);
          },
        },
      }),
    holdings: {
      ownedSets: async () => o.places ?? [],
      wantedSets: o.wanted ?? (async () => /** @type {any[]} */ ([])),
      recordedStates: async () => o.recorded ?? [],
      desiredStates: async () => o.desired ?? [],
    },
    priceRun: {
      writeDailyStatus: o.daily ?? (async () => 3),
      setsWithAlert: o.alarms ?? (async () => /** @type {any[]} */ ([])),
    },
    jobState: {
      readState: async (/** @type {string} */ key) => seen.state[key] ?? null,
      setState: async (/** @type {string} */ key, /** @type {string} */ v) => {
        seen.state[key] = v;
      },
    },
    mail: {},
  };
  return k;
}

const job = (/** @type {any} */ k) => ({
  signal: new AbortController().signal,
  progress: async (/** @type {any} */ p) => {
    k.seen.progress.push(p);
  },
});
const status = (/** @type {any} */ k) => JSON.parse(k.seen.state.preis_job_stand ?? '{}');

test('without BrickLink credentials the run only notes that it skipped', async () => {
  const k = context({ noKey: true, places: [{ user_id: 1, set_number: '10294-1' }] });
  await runPriceRefresh(k);
  assert.match(status(k).log[0], /credentials not configured/);
  assert.deepEqual(k.seen.asked, []);
});

test('a lock held elsewhere moves the job by a minute; a broken lock runs without it', async () => {
  const taken = context({ lock: 'taken', places: [{ user_id: 1, set_number: '10294-1' }] });
  await assert.rejects(
    runPriceRefresh(taken),
    (/** @type {any} */ e) => e instanceof JobMove && e.dueAt.getTime() === NOW + 60_000,
  );
  const broken = context({ lock: 'broken' });
  await runPriceRefresh(broken, job(broken));
  const log = status(broken).log.join('\n');
  assert.match(log, /lock not available \(pool exhausted\)/);
  assert.match(log, /No sets, nothing to do/);
  assert.deepEqual(
    broken.seen.progress.map((/** @type {any} */ p) => p.parts?.[0]?.code),
    ['starting'],
  );
});

test('a full run: cached, gear, zero answers with fallback, errors and both conditions', async () => {
  const k = context({
    places: [
      { user_id: 2, set_number: '10294-1' },
      { user_id: 1, set_number: '21318-1' },
      { user_id: 1, set_number: '9001-1' },
      { user_id: 1, set_number: '7500-1' },
      { user_id: 1, set_number: '6000-1' },
      { user_id: 1, set_number: 'not valid' },
    ],
    wanted: async () => {
      throw new Error('wanted down');
    },
    recorded: [
      { set_number: '21318-1', c: 'U' },
      { set_number: '21318-1', c: 'n' },
    ],
    cache: { '6000-1|N': { avg_price: '4.00', fetched_at: new Date(NOW - HOUR) } },
    guide: (/** @type {string} */ sn, /** @type {string} */ c) => {
      if (sn === '7500-1') throw new Error('bad gateway at BrickLink');
      if (sn === '10294-1' && c === 'N') return { avg_price: '0', qty_avg_price: '0' };
      return { avg_price: '12.00', qty_avg_price: '11.00' };
    },
    daily: async () => {
      throw new Error('snapshot failed');
    },
  });
  await runPriceRefresh(k, job(k));
  assert.deepEqual(k.seen.asked.sort(), ['10294-1|N', '10294-1|U', '21318-1|N', '21318-1|U', '7500-1|N']);
  assert.deepEqual(k.seen.history.sort(), ['10294-1|U', '21318-1|N', '21318-1|U']);
  const s = status(k);
  assert.deepEqual([s.lastUpdated, s.lastErrors], [3, 0]);
  const log = s.log.join('\n');
  assert.match(log, /wanted list not readable/);
  assert.match(log, /Error 7500-1 \(N\): bad gateway/);
  assert.match(log, /Done: 3 updated, 3 skipped, 0 errors —/);
  assert.equal(k.seen.released, 1);
  const last = k.seen.progress.at(-1);
  assert.deepEqual([last.text, last.without], ['ohne Tagesstand', ['daily-state']]);
  assert.equal(k.seen.progress.find((/** @type {any} */ p) => p.parts?.[0]?.code === 'updated_errors')?.done, 6);
});

test('BrickLink in maintenance: said once, the remaining sets are left out', async () => {
  const k = context({
    places: Array.from({ length: 7 }, (_, i) => ({ user_id: 1, set_number: `100${i}-1` })),
    guide: () => {
      throw new BricklinkNotReachable('redirect');
    },
    alarms: async () => ['1000-1'],
  });
  await runPriceRefresh(k, job(k));
  const log = status(k).log.join('\n');
  assert.equal(log.match(/not reachable \(maintenance\)/g)?.length, 1);
  assert.match(log, /7 left out because of BrickLink not reachable/);
  assert.deepEqual(k.seen.alertsRead, ['1000-1']);
  // Five run in parallel and are asked; the two after them are not.
  assert.equal(k.seen.asked.length, 5);
});

test('the daily limit stops a set before BrickLink is asked; a failing run is recorded and thrown', async () => {
  const k = context({ quota: 0 });
  assert.equal(await fetchAndCachePrice(k, '1000-1', 'N', 'sold', 'CHF', 1), 'rate_limited');
  assert.deepEqual(k.seen.asked, []);
  const failing = context({ places: [{ user_id: 1, set_number: '1000-1' }] });
  failing.holdings.recordedStates = async () => {
    throw new Error('states unreadable');
  };
  await assert.rejects(runPriceRefresh(failing), /states unreadable/);
  assert.match(status(failing).log[0], /Fatal: states unreadable/);
  assert.equal(failing.seen.released, 1);
});

test('an immediate fetch takes the hint and every wanted condition; limits end it early', async () => {
  const k = context({ desired: [{ set_number: '1000-1', c: 'N' }] });
  assert.deepEqual((await conditionsNeededFor(k, '1000-1', 1, 'U')).sort(), ['N', 'U']);
  assert.deepEqual(await conditionsNeededFor(context(), '1000-1', 1), ['N']);
  await fetchPriceForSet(k, '1000-1', 1, 'U');
  assert.deepEqual(k.seen.asked.sort(), ['1000-1|N', '1000-1|U']);
  const limited = context({ quota: 0, desired: [{ set_number: '1000-1', c: 'N' }] });
  await fetchPriceForSet(limited, '1000-1', 1, 'U');
  assert.deepEqual(limited.seen.asked, []);
  const none = context({ noKey: true });
  await fetchPriceForSet(none, '1000-1', 1);
  await fetchPriceForSet(none, 'x y', 1);
  assert.deepEqual(none.seen.asked, []);
  const offline = context();
  offline.holdings.recordedStates = async () => {
    throw new Error('connect ECONNREFUSED');
  };
  await fetchPriceForSet(offline, '1000-1', 1);
  assert.deepEqual(offline.seen.asked, []);
});

test('the price layer: cache, fallback, known-empty rows, failed fetches and the quota', async () => {
  const ttl = 24;
  const fresh = new Date(NOW - HOUR);
  // From the cache, without BrickLink.
  const cached = context({ cache: { '1-1|U': { avg_price: '7.5', fetched_at: fresh } } });
  assert.deepEqual(await prices.fetchPrice(cached, '1-1', 'U', 'sold', 'CHF', ttl), {
    min_price: 0,
    avg_price: 7.5,
    max_price: 0,
    qty_avg_price: 0,
    from_cache: true,
  });
  // Gear without a BrickLink entry.
  assert.equal((await prices.fetchPrice(context(), '9001-1', 'N', 'sold', 'CHF', ttl)).bl_unknown, true);
  // Fresh from BrickLink.
  const asked = await prices.fetchPrice(context(), '2-1', 'N', 'sold', 'CHF', ttl);
  assert.deepEqual([asked.from_cache, asked.condition_used, asked.avg_price], [false, 'N', 10]);
  // The other condition from the cache as fallback.
  const fallback = context({
    guide: () => ({ avg_price: 0 }),
    cache: { '3-1|N': { avg_price: '3', fetched_at: fresh } },
  });
  const fb = await prices.fetchPrice(fallback, '3-1', 'U', 'sold', 'CHF', ttl);
  assert.deepEqual([fb.is_fallback, fb.condition_used, fb.avg_price], [true, 'N', 3]);
  // Both known empty and fresh: no price, nothing asked.
  const empty = context({
    cache: { '4-1|N': { avg_price: 0, fetched_at: fresh }, '4-1|U': { avg_price: 0, fetched_at: fresh } },
  });
  assert.deepEqual(
    [(await prices.fetchPrice(empty, '4-1', 'N', 'sold', 'CHF', ttl)).no_price, empty.seen.asked],
    [true, []],
  );
  // Both fetched, both zero: no price, freshly checked.
  const zeros = context({ guide: () => ({ avg_price: 0 }) });
  const zero = await prices.fetchPrice(zeros, '5-1', 'N', 'sold', 'CHF', ttl);
  assert.deepEqual([zero.no_price, zero.from_cache, zeros.seen.asked], [true, false, ['5-1|N', '5-1|U']]);
  // The other condition fetched with a price.
  const other = context({
    guide: (/** @type {string} */ _s, /** @type {string} */ c) => ({ avg_price: c === 'U' ? 8 : 0 }),
  });
  const o = await prices.fetchPrice(other, '6-1', 'N', 'sold', 'CHF', ttl);
  assert.deepEqual([o.is_fallback, o.from_cache, o.avg_price], [true, false, 8]);
  // Every fetch fails: an error, as the quota allows.
  const broken = () => {
    throw new Error('down');
  };
  await assert.rejects(prices.fetchPrice(context({ guide: broken }), '7-1', 'N', 'sold', 'CHF', ttl), {
    code: 'no_bricklink_price',
  });
  await assert.rejects(prices.fetchPrice(context({ guide: broken, quota: 1 }), '7-1', 'N', 'sold', 'CHF', ttl), {
    code: 'bricklink_daily_limit',
  });
  await assert.rejects(prices.fetchPrice(context({ quota: 0 }), '7-1', 'N', 'sold', 'CHF', ttl), {
    code: 'bricklink_daily_limit',
  });
  assert.equal(
    await prices.priceOrNone(prices.fetchPrice(context({ guide: broken }), '7-1', 'N', 'sold', 'CHF', ttl)),
    null,
  );
  await assert.rejects(prices.priceOrNone(prices.fetchPrice(context({ quota: 0 }), '7-1', 'N', 'sold', 'CHF', ttl)), {
    code: 'bricklink_daily_limit',
  });
  // Preloaded catalog and cache.
  const pre = {
    catalog: new Map([['8-1', { is_gear: true, bl_type: 'NONE', fetched_at: new Date(NOW) }]]),
    cache: new Map([['10-1|N', { avg_price: '2', fetched_at: fresh }]]),
  };
  assert.equal((await prices.fetchPrice(context(), '8-1', 'N', 'sold', 'CHF', ttl, pre)).bl_unknown, true);
  assert.equal((await prices.fetchPrice(context(), '10-1', 'N', 'sold', 'CHF', ttl, pre)).avg_price, 2);
});

test('prices from stock: fallback, known empty, pending, and stale rows reported', () => {
  const ttl = 24;
  /** @type {[number, boolean][]} */
  const seen = [];
  const note = (/** @type {any} */ row, /** @type {boolean} */ stale) => seen.push([Number(row.avg_price), stale]);
  const rows = new Map([
    ['1-1|N', { avg_price: '5', fetched_at: new Date(NOW - 30 * HOUR) }],
    ['2-1|U', { avg_price: '0', fetched_at: new Date(NOW - HOUR) }],
    ['2-1|N', { avg_price: '0', fetched_at: new Date(NOW - HOUR) }],
  ]);
  const pre = {
    withoutPrice: new Set(['9-1']),
    cache: rows,
  };
  const fb = prices.setPriceFromCachedRows('1-1', 'U', ttl, NOW, pre, note);
  assert.deepEqual([fb.avg_price, fb.is_fallback, fb.condition_used], [5, true, 'N']);
  assert.deepEqual(seen, [[5, true]]);
  assert.equal(prices.setPriceFromCachedRows('2-1', 'U', ttl, NOW, pre).no_price, true);
  assert.deepEqual(prices.setPriceFromCachedRows('3-1', 'N', ttl, NOW, pre), {
    min_price: 0,
    avg_price: 0,
    max_price: 0,
    qty_avg_price: 0,
    from_cache: false,
    pending: true,
  });
  assert.equal(prices.setPriceFromCachedRows('9-1', 'N', ttl, NOW, pre).bl_unknown, true);
  assert.equal(prices.cacheUsable({ avg_price: 0 }, ttl, NOW), false);
  assert.equal(prices.cacheUsable({ avg_price: 0, fetched_at: new Date(NOW - 7 * HOUR) }, ttl, NOW), false);
});
