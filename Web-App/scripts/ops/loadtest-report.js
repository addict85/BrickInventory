'use strict';

// What the load test measures and how it reports: the endpoints, percentiles, and a pass against its budget.

/**
 * Readable text of a caught error.
 *
 * Deliberately an own, short version instead of src/infra/error: this script
 * runs as a standalone tool via `node`, without the build — it cannot
 * load a TypeScript module at all. The rule is the same: a thrown
 * string or an object without `message` should not end as "undefined".
 * @param {unknown} e
 * @returns {string}
 */
function errorText(e) {
  if (e instanceof Error && e.message) return e.message;
  if (typeof e === 'string' && e) return e;
  // The detour via the intermediate variable is necessary because `typeof e === 'object'`
  // narrows the type to `object`, which knows no `message`.
  const m = e ? /** @type {any} */ (e).message : undefined;
  if (typeof m === 'string' && m) return m;
  // `String([])` is empty — see src/infra/error.ts, found there.
  return e === null || e === undefined ? 'unknown error' : String(e) || 'unknown error';
}

/** @typedef {{ measurement: Record<string, number[]>, error: Record<string, number>, total: number, sec: number,
 *   errors: number, loopP99Ms: number }} Pass */
/** @typedef {{ duration_s: number, import_duration_s: number, import_rows: number, lists: string[],
 *   lists_p95_ms: number, max_error_rate: number, event_loop_p99_ms: number }} Concurrent */

// The endpoints a session actually touches: open the gallery, page through
// parts, look at finances. The id names the endpoint in loadtest-budget.json. The parts list asks
// as both apps do (exclude_manual=1, read from the summary); manual parts have their own list.
/** @type {Array<[string, string, string]>} */
const PATHS = [
  ['gallery-1', 'Galerie (Seite 1)', '/api/v2/sets?page=1&page_size=60'],
  ['gallery-5', 'Galerie (Seite 5)', '/api/v2/sets?page=5&page_size=60'],
  ['set-detail', 'Set-Detail', '/api/v2/sets/10001-1'],
  ['parts-list', 'Teile-Liste', '/api/v2/parts?exclude_manual=1&page=1&page_size=60'],
  ['parts-search', 'Teile-Suche', '/api/v2/parts?exclude_manual=1&search=Part%201&page=1&page_size=60'],
  ['parts-stats', 'Teile-Statistik', '/api/v2/parts/stats'],
  ['minifigs', 'Minifiguren', '/api/v2/minifigs?page=1&page_size=60'],
  ['valuation', 'Bewertung Sets', '/api/v2/finance/valuation'],
  ['pnl', 'GuV', '/api/v2/finance/pnl'],
  ['overview', 'Finanzübersicht', '/api/v2/finance/overview?period=year'],
];

// What --latency measures against scripts/ops/latency-budget.json: the large reads of a big collection.
// The id names the endpoint there.
/** @type {Array<[string, string, string]>} */
const LATENCY_PATHS = [
  ['gallery', 'Galerie (Seite 1)', '/api/v2/sets?page=1&page_size=60'],
  ['gallery-value', 'Galerie nach Wert (Seite 1)', '/api/v2/sets?sort=value_desc&page=1&page_size=60'],
  ['gallery-value-deep', 'Galerie nach Wert (Seite 40)', '/api/v2/sets?sort=pnl_desc&page=40&page_size=60'],
  ['gallery-price', 'Galerie nach Kaufpreis (Seite 1)', '/api/v2/sets?sort=price_desc&page=1&page_size=60'],
  ['set-detail', 'Set-Detail', '/api/v2/sets/10001-1'],
  ['set-parts', 'Teile eines Sets', '/api/v2/parts?set_number=10001-1&page_size=5000'],
  ['parts-manual', 'Eigene Teile (Seite 1)', '/api/v2/parts/manual?page=1&page_size=60'],
  ['pnl', 'GuV', '/api/v2/finance/pnl'],
  ['overview', 'Finanzübersicht', '/api/v2/finance/overview?period=year'],
  ['overview-pieces', 'Finanzübersicht mit Teilen und Figuren', '/api/v2/finance/overview?period=year&pieces=1'],
  ['curve', 'Wertkurve (Zeitraumwechsel)', '/api/v2/finance/curve?period=month'],
  ['export', 'Datenexport (ZIP)', '/api/v2/settings/export/data'],
];

/**
 * @param {number[]} arr
 * @param {number} p  share between 0 and 1, e.g. 0.5 for the median
 */
/**
 * @param {number[]} arr
 * @param {number} p
 * @returns {number}
 */
const percentile = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  // The index is capped by the Math.min and the list is not empty —
  // `?? 0` is the assurance for the checker, not a second case.
  return s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0;
};

/**
 * @param {Pass} pass
 * @param {Record<string, number>} alone
 */
function printPass(pass, alone) {
  console.log(`\n${pass.total} requests in ${pass.sec.toFixed(1)} s = ${(pass.total / pass.sec).toFixed(0)}/s`);
  console.log(`event loop delay p99 ${pass.loopP99Ms.toFixed(1)} ms\n`);
  console.log('Endpoint                    alone     p50     p95     max   factor   n');
  console.log('─'.repeat(76));
  for (const [, name] of PATHS) {
    // An endpoint no user hit during the runtime has no measurements.
    const w = pass.measurement[name] ?? [];
    const reference = alone[name] ?? 0;
    const p50 = percentile(w, 0.5),
      p95 = percentile(w, 0.95),
      max = Math.max(0, ...w);
    const factor = reference > 0 ? p50 / reference : 0;
    console.log(
      `${name.padEnd(24)} ${reference.toFixed(0).padStart(6)}  ${p50.toFixed(0).padStart(6)}  ` +
        `${p95.toFixed(0).padStart(6)}  ${max.toFixed(0).padStart(6)}  ${factor.toFixed(1).padStart(6)}x  ${String(w.length).padStart(4)}`,
    );
  }
}

/**
 * @param {string} label
 * @param {Pass} pass
 * @param {Concurrent} budget
 * @param {string[]} over
 * @param {boolean} latency  whether the lists' p95 counts in this pass (not beside an import)
 */
function checkPass(label, pass, budget, over, latency) {
  const rate = pass.total ? pass.errors / pass.total : 1;
  if (rate > budget.max_error_rate) over.push(`${label}: error rate ${(rate * 100).toFixed(2)} %`);
  if (pass.loopP99Ms > budget.event_loop_p99_ms)
    over.push(`${label}: event loop delay p99 ${pass.loopP99Ms.toFixed(1)} ms, budget ${budget.event_loop_p99_ms} ms`);
  if (!latency) return;
  for (const [id, name] of PATHS) {
    if (!budget.lists.includes(id)) continue;
    const p95 = percentile(pass.measurement[name] ?? [], 0.95);
    if (p95 > budget.lists_p95_ms)
      over.push(`${label}: ${name} p95 ${p95.toFixed(0)} ms, budget ${budget.lists_p95_ms} ms`);
  }
}

/**
 * The errors of every pass, or the line that there were none. The pass beside the import belongs here too: its
 * errors would otherwise stand above a line denying them.
 * @param {{ error: Record<string, number> }[]} passes
 * @returns {boolean} whether all passes went without an error
 */
function printErrors(passes) {
  const errors = passes.flatMap(p => Object.entries(p.error));
  if (!errors.length) {
    console.log('\n✅ No errors; every response HTTP 200.');
    return true;
  }
  console.log('\n⚠️  Errors:');
  for (const [k, n] of errors) console.log(`  ${n}× ${k}`);
  return false;
}

module.exports = { PATHS, LATENCY_PATHS, percentile, errorText, printPass, checkPass, printErrors };
