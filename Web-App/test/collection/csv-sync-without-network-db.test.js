/**
 * If the catalog sync fails at startup (no network), the server still
 * reports “ready” — otherwise the startup screen stays.
 *
 * Counter-check (measured on 28.10.2026): the ready report removed in the catch branch of
 * run() → red: “without network the server is ready anyway”.
 * Counter-check (30.10.2026): `throw e` in the catch branch replaced by `return` →
 * red: the same test (“Missing expected rejection”) — the job would consider the
 * failed sync done and retry it only the next day.
 *
 * Counter-check (09.11.2026): in runWorker() the unlink taken out of the finally branch → red:
 *   “the temporary file does not stay behind after a failure” (colors.csv.tmp stayed).
 * Counter-check (07.12.2026): in publicStartState() `step_parts` always [] → red: “without network the
 *   server is ready anyway” (the signed-in client gets no codes for the step).
 * Counter-check (07.12.2026): reporter() back to sending `step: \`CSV-Import: …\`` next to the parts → red:
 *   “the job reports its steps as codes only”; the file's code left out of `parts` (only the sub part,
 *   as before) → red: the same test (`[]` instead of the file and phase codes).
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

// Every fetch fails immediately — like a computer without network.
const Module = require('node:module');
const _realRequire = Module.prototype.require;
Module.prototype.require = function (/** @type {string} */ name, ...rest) {
  const m = _realRequire.call(this, name, ...rest);
  if (name.replace(/^node:/, '') === 'https')
    return {
      ...m,
      get: () => {
        const req = /** @type {any} */ (new EventEmitter());
        req.setTimeout = () => req;
        setImmediate(() => req.emit('error', new Error('getaddrinfo ENOTFOUND cdn.rebrickable.com')));
        return req;
      },
    };
  return m;
};

const { buildAndRequire, testData, testSources } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const fs = require('node:fs');
const path = require('node:path');

// With `tempFile` the download creates the file and succeeds; the import afterwards does not exist here.
let tempFile = false;
const original = _req('clients/rebrickableCsv.js');
testSources(null, {
  loadCatalogCsv: async (/** @type {string} */ file, /** @type {string} */ target, /** @type {unknown} */ o) => {
    if (!tempFile) return original.loadCatalogCsv(file, target, o);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, 'id,name\n1,Rot\n');
  },
});

test('catalog reconciliation without network', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req, { runMigrate: false }))) return;
  const prior = (await db.get(`SELECT value FROM run_state WHERE key='rb_csv_last_sync'`))?.value ?? null;
  await db.run(`DELETE FROM run_state WHERE key IN ('rb_csv_last_sync','startup_status')`);
  const condition = _req('src/jobQueue/state/startState.js');
  await condition.reportStartState({ ready: false, parts: [{ code: 'catalog_loading' }], progress: 0, total: 6 });
  try {
    await t.test('without network the server is ready anyway', async () => {
      await assert.rejects(
        _req('src/catalogSync/csvSync.js').run(),
        'der Auftrag soll den Fehler sehen und wiederholen',
      );
      const state = await condition.currentStartState();
      assert.equal(state.ready, true, JSON.stringify(state));
      const saved = JSON.parse((await db.get(`SELECT value FROM run_state WHERE key='startup_status'`)).value);
      assert.equal(saved.ready, true, 'the other workers read the state from the database');
      // The step as codes for the clients' language; only a signed-in client sees which step it is.
      assert.deepEqual(condition.publicStartState(saved, true).step_parts, [{ code: 'catalog_not_loaded' }]);
      assert.deepEqual(condition.publicStartState(saved, false).step_parts, []);
    });
    /** @type {Record<string, unknown>[]} */
    const reported = [];
    await t.test('the temporary file does not stay behind after a failure', async () => {
      const tmp = path.join(_req('src/infra/appPaths.js').DATA_DIR, 'colors.csv.tmp');
      tempFile = true;
      try {
        const csvRun = { progress: async (/** @type {Record<string, unknown>} */ f) => !!reported.push(f) };
        await assert.rejects(_req('src/catalogSync/csvSync.js').run(csvRun));
      } finally {
        tempFile = false;
      }
      assert.equal(fs.existsSync(tmp), false, `${tmp} is still there`);
    });
    // Monitor, job list and app word the codes; a sentence of the server's would stay in one language.
    await t.test('the job reports its steps as codes only', () => {
      assert.ok(reported.length >= 2, JSON.stringify(reported));
      for (const f of reported) assert.deepEqual(Object.keys(f).sort(), ['done', 'parts', 'total'], JSON.stringify(f));
      const codes = reported.map(f => /** @type {{ code: string }[]} */ (f.parts).map(p => p.code).join(' '));
      assert.deepEqual(codes.slice(0, 1), ['csv_colors csv_downloading']);
      assert.ok(codes.includes('csv_colors csv_importing'), codes.join(' | '));
    });
  } finally {
    if (prior !== null)
      await db.run(
        `INSERT INTO run_state (key, value) VALUES ('rb_csv_last_sync',$1)
                                       ON CONFLICT (key) DO UPDATE SET value = $1`,
        [prior],
      );
    await db.pool.end().catch(() => {});
  }
});
