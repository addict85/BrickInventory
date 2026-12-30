/**
 * The monitoring tiles (src/management/jobMonitor.ts) from a recorded context: which state and
 * subtitle each tile shows for the counts the database and run_state deliver, including damaged
 * and unreadable parts.
 *
 * Counter-checks (19.12.2026, each alone, then reverted):
 *   A  imagesInProgress() without the reset of an orphaned counter → red “an orphaned image counter …”
 *   B  pdfJobStatus() counts a broken job file as finished → red “PDF jobs …”
 *   C  boIdsTile() “done” only when every number was found → red “Brick Owl's numbers …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-'));
process.env.APP_ROOT = ROOT;
require('../helpers/sources').buildAndRequire();
const dist = (/** @type {string} */ rel) => require(path.join(__dirname, '..', '..', 'dist', rel));
const { jobMonitor } = dist('src/management/jobMonitor.js');
const { PDF_JOB_DIR } = dist('src/infra/appPaths.js');
const { IMAGE_LOAD_COUNTER, BL_IDS_STAGE } = dist('src/catalogSync/index.js');

test.after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 11, 19, 12);
const fail = async () => {
  throw new Error('db down');
};

/** A context with counts `c` and run_state `state`; `o` replaces whole parts. */
function context(
  /** @type {Record<string, any>} */ c = {},
  /** @type {Record<string, string | Error | null>} */ state = {},
  o = {},
) {
  /** @type {[string, unknown][]} */
  const written = [];
  const n = (/** @type {string} */ name) => (typeof c[name] === 'function' ? c[name] : async () => c[name] ?? 0);
  return {
    written,
    clock: { now: () => NOW },
    jobAdmin: { lastPerKind: async () => c.lastPerKind ?? [] },
    jobQueue: { countKind: c.countKind ?? (async () => /** @type {any} */ (null)) },
    jobState: {
      readState: async (/** @type {string} */ key) => {
        const v = state[key];
        if (v instanceof Error) throw v;
        return v ?? null;
      },
      setState: async (/** @type {string} */ key, /** @type {unknown} */ v) => {
        written.push([key, v]);
      },
    },
    externalSources: { brickset: { numbers: c.brickset ?? (async () => ({ waiting: 0, due: 0 })) } },
    management: {
      mappedParts: n('mapped'),
      bricklinkParts: n('blTotal'),
      brickowlNumbers: async () => c.boNumbers ?? { total: 0, found: 0, open: 0 },
      rbParts: n('rbParts'),
      rbInventoryParts: n('rbInventory'),
      partImagesOpen: n('partsOpen'),
      partImagesDone: n('partsDone'),
      setMinifigImagesOpen: n('setFigs'),
      holdingMinifigImagesOpen: n('holdingFigs'),
      catalogImagesOpen: n('catalogOpen'),
    },
    settings: {
      globalValuesWithoutSecrets: async () => ({ job_time_csv_sync: '03:30' }),
      globalSetting: async () => 30,
    },
    ...o,
  };
}

const codes = (/** @type {{ code: string }[]} */ parts) => parts.map(p => p.code);

test('a finished run: all parts mapped, instructions done, Brickset sets due, images cached', async () => {
  const k = context(
    {
      mapped: 10,
      blTotal: 10,
      rbParts: 5,
      partsDone: 7,
      countKind: async () => ({ pending: 0, running: 0, done: 4, error: 1 }),
      brickset: async () => ({ waiting: 5, due: 2 }),
      lastPerKind: [{ type: 'csv_sync', status: 'running', progress: { stage: BL_IDS_STAGE, done: 3, total: 9 } }],
    },
    { rb_csv_last_sync: '2026-12-18' },
  );
  const r = await jobMonitor(k);
  assert.deepEqual(
    [r.jobs.blIds.status, r.jobs.blIds.sub, codes(r.jobs.blIds.sub_parts)],
    ['done', 'Alle 10 gemappt', ['all_mapped']],
  );
  assert.deepEqual(
    [r.jobs.instrQueue.status, r.jobs.instrQueue.sub, r.jobs.instrQueue.total],
    ['done', 'Alle erledigt', 5],
  );
  assert.deepEqual(r.jobs.bricksetRetry.sub_parts, [{ code: 'retry_ready', values: { n: 2, w: 3 } }]);
  assert.equal(r.jobs.bricksetRetry.sub, '2 Sets bereit zum Retry, 3 warten');
  assert.deepEqual([r.jobs.imgDl.status, r.jobs.imgDl.sub], ['done', 'Alle 7 Bilder gecacht']);
  assert.deepEqual(r.db.csv_cache, { parts: 5, inventory_parts: 0, last_sync: '2026-12-18' });
  assert.deepEqual(r.db.instr_queue, { pending: 0, done: 4, failed: 1 });
  assert.equal(r.schedules.csvImport.time, '03:30');
  assert.deepEqual(r.schedules.priceJob, { type: 'interval', minutes: 30 });
  assert.equal(r.degraded, undefined);
});

test("Brick Owl's numbers: done once all were asked for, found or not; an error stays readable", async () => {
  const tile = async (/** @type {any} */ boNumbers, /** @type {any[]} */ lastPerKind = []) =>
    (await jobMonitor(context({ boNumbers, lastPerKind }))).jobs.boIds;
  const done = await tile({ total: 10, found: 8, open: 0 });
  assert.deepEqual([done.status, done.sub_parts], ['done', [{ code: 'part_mapped', values: { n: 8, total: 10 } }]]);
  const open = await tile({ total: 10, found: 7, open: 2 });
  assert.deepEqual([open.status, open.progress, codes(open.sub_parts)], ['idle', 8, ['part_mapped', 'pending']]);
  const failed = [{ type: 'brickowl_ids', status: 'error', error_message: 'Brick Owl 403' }];
  const error = await tile({ total: 10, found: 7, open: 2 }, failed);
  assert.deepEqual([error.status, error.sub_parts], ['error', [{ code: 'text', values: { text: 'Brick Owl 403' } }]]);
  const names = Object.keys((await jobMonitor(context())).jobs);
  assert.equal(names.indexOf('boIds'), names.indexOf('blIds') + 1, 'beside BrickLink');
});

test('a running mapping and open instructions; Brickset waits for tomorrow', async () => {
  const r = await jobMonitor(
    context({
      mapped: 3,
      blTotal: 10,
      countKind: async () => ({ pending: 2, running: 1, done: 0, error: 0 }),
      brickset: async () => ({ waiting: 4, due: 0 }),
      lastPerKind: [{ type: 'csv_sync', status: 'running', progress: { stage: BL_IDS_STAGE } }],
    }),
  );
  assert.deepEqual([r.jobs.blIds.status, r.jobs.blIds.sub], ['running', '3 / 10 gemappt']);
  assert.deepEqual([r.jobs.instrQueue.status, r.jobs.instrQueue.sub], ['running', '3 ausstehend']);
  assert.deepEqual([r.jobs.bricksetRetry.status, codes(r.jobs.bricksetRetry.sub_parts)], ['idle', ['wait_tomorrow']]);
  const idle = await jobMonitor(context({ mapped: 1, blTotal: 2 }));
  assert.equal(idle.jobs.blIds.status, 'idle');
});

test('an orphaned image counter is reset; broken and unreadable states are reported', async () => {
  const k = context(
    { mapped: fail, brickset: fail, countKind: fail },
    { [IMAGE_LOAD_COUNTER]: '5', imgredl_status: '{broken', imgqueue_last_run: new Error('db down') },
  );
  const r = await jobMonitor(k);
  assert.deepEqual(k.written, [[IMAGE_LOAD_COUNTER, 0]]);
  assert.deepEqual([r.jobs.imgDl.status, r.jobs.imgDl.queue_last_run], ['done', null]);
  assert.deepEqual([...r.degraded].sort(), ['bl_mapping', 'brickset', 'imgqueue_last_run', 'instructions']);
  assert.equal(r.jobs.bricksetRetry.sub, 'Keine ausstehenden Einträge');
});

test('images loading and a reload in progress run the tile; the scanning phase says so', async () => {
  const state = {
    [IMAGE_LOAD_COUNTER]: '9',
    imgredl_status: JSON.stringify({ running: true, at: NOW - 1000, done: 2, total: 6 }),
  };
  const r = await jobMonitor(context({ partsOpen: 3, setFigs: 1, partsDone: 2 }, state));
  assert.deepEqual([r.jobs.imgDl.status, r.jobs.imgDl.total], ['running', 6]);
  assert.equal(r.jobs.imgDl.sub, '4 Bilder werden geladen · ↻ 2/6 fehlende neu geladen');
  assert.deepEqual(r.jobs.imgDl.sub_parts, [
    { code: 'images_loading', values: { n: 4 } },
    { code: 'reloaded', values: { n: 2, total: 6 } },
  ]);
  const scanning = await jobMonitor(
    context({ holdingFigs: 2 }, { imgredl_status: JSON.stringify({ running: true, phase: 'scanning' }) }),
  );
  assert.deepEqual(
    [scanning.jobs.imgDl.status, codes(scanning.jobs.imgDl.sub_parts)],
    ['running', ['images_open', 'new_search']],
  );
  assert.equal(scanning.jobs.imgDl.sub, '2 Bilder noch nicht gecacht · ↻ suche fehlende Bilder…');
  const stale = await jobMonitor(
    context({ partsOpen: 1 }, { imgredl_status: JSON.stringify({ running: true, at: NOW - 3_600_000, done: 1 }) }),
  );
  assert.deepEqual([stale.jobs.imgDl.status, stale.jobs.imgDl.sub], ['idle', '1 Bilder noch nicht gecacht']);
});

test('catalog images waiting: the hint says whether and since when the queue job ran', async () => {
  const never = await jobMonitor(context({ catalogOpen: 4, partsDone: 1 }));
  assert.deepEqual(codes(never.jobs.imgDl.sub_parts), ['imgs_cached', 'catalog_queue', 'never_ran']);
  assert.equal(never.jobs.imgDl.sub_parts[0].ago, 'holding');
  assert.equal(
    never.jobs.imgDl.sub,
    'Bestand: Alle 1 Bilder gecacht · 4 Katalog-Bilder in Warteschlange · Job noch nicht gelaufen',
  );
  assert.equal(never.jobs.imgDl.status, 'idle');
  const late = await jobMonitor(
    context({ catalogOpen: 4 }, { imgqueue_last_run: JSON.stringify({ zeit: NOW - 20 * 60_000 }) }),
  );
  assert.deepEqual(late.jobs.imgDl.sub_parts.at(-1), { code: 'no_run', values: { min: 20 } });
  assert.match(late.jobs.imgDl.sub, /seit 20 min kein Durchgang/);
  const fresh = await jobMonitor(
    context({ catalogOpen: 4 }, { imgqueue_last_run: JSON.stringify({ zeit: NOW - 1000 }) }),
  );
  assert.deepEqual(
    [fresh.jobs.imgDl.status, codes(fresh.jobs.imgDl.sub_parts)],
    ['running', ['imgs_cached', 'catalog_queue']],
  );
  assert.equal(fresh.jobs.imgDl.queue_last_run, NOW - 1000);
});

test('PDF jobs: running ones first, then finished ones; a broken file counts as neither', async () => {
  const none = await jobMonitor(context());
  assert.deepEqual([none.jobs.pdfJobs.status, none.jobs.pdfJobs.sub], ['done', 'Keine aktiven Jobs']);
  fs.mkdirSync(PDF_JOB_DIR, { recursive: true });
  fs.writeFileSync(path.join(PDF_JOB_DIR, 'a.json'), JSON.stringify({ status: 'done' }));
  fs.writeFileSync(path.join(PDF_JOB_DIR, 'b.json'), '{broken');
  fs.writeFileSync(path.join(PDF_JOB_DIR, 'c.txt'), 'ignored');
  const ready = await jobMonitor(context());
  assert.deepEqual(
    [ready.jobs.pdfJobs.status, ready.jobs.pdfJobs.sub_parts],
    ['idle', [{ code: 'pdf_ready', values: { n: 1 } }]],
  );
  assert.equal(ready.jobs.pdfJobs.sub, '1 PDF(s) bereit zum Download');
  fs.writeFileSync(path.join(PDF_JOB_DIR, 'd.json'), JSON.stringify({ status: 'running' }));
  const running = await jobMonitor(context());
  assert.deepEqual([running.jobs.pdfJobs.status, running.jobs.pdfJobs.sub], ['running', '1 PDF(s) werden erstellt']);
});
