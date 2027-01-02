/**
 * A restart of the server in the middle of an import books no row twice. The CSV of parts and minifigures continues
 * behind the rows its journal names; the wanted list, which has no journal, stops with a report of what is there
 * and never writes a second time.
 *
 * The restart is the real one: the worker stops while a row is being written and another worker takes over.
 *
 * Counter-checks (each alone, as patches in test-counterchecks/):
 *   A  importPartsCsv() does not skip the rows written before → red: “parts: …”
 *   B  importMinifigsCsv() does not skip them → red: “minifigs: …”
 *   C  checkpoint() never throws → red: “parts: …” (nothing was left for the second worker)
 *   D  forgetOtherRuns() deletes every other run → red: “another import keeps the entries of a waiting one”
 *   E  importWantedList() does not ask `stopping` → red: “a wanted list stops …”
 *   F  importWantedXml() ignores the mark of an earlier attempt → red: “a wanted list that was handed back …”
 *   G  a journal entry without a row counts as none → red: “entries of a version that did not count rows”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { until } = require('../helpers/time');
const db = S.testData();

const PROBE = 93_002;
const ROWS = 5;

test('an import across a restart', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const uid = (
    await db.get(`INSERT INTO users (username, password_hash, is_active) VALUES ($1, 'x', true) RETURNING id`, [
      `import_resume_${process.pid}`,
    ])
  ).id;
  const services = S.testServices();
  const { startJobWorker } = _req('jobs/startJobs.js');
  const { runImport } = _req('src/collection/importJobs.js');
  const worker = () => startJobWorker(services, { kinds: ['csv_import'], tickMs: 50 });
  t.after(async () => {
    await S.testAccess().notification.close();
    await db.pool.end().catch(() => {});
  });

  /** Stops the worker while it writes the row `where` matches, then lets another one take over.
   * @param {string} table @param {string} where @param {string} source @param {object} input */
  const acrossRestart = async (table, where, source, input) => {
    // The first time only: the worker that takes over writes the same table.
    await db.pool.query(`CREATE SEQUENCE IF NOT EXISTS import_resume_once`);
    await db.pool.query(`CREATE OR REPLACE FUNCTION import_resume_probe() RETURNS trigger LANGUAGE plpgsql
      SECURITY DEFINER AS $$ BEGIN
      IF NEW.user_id = ${uid} AND ${where} AND nextval('public.import_resume_once') = 1 THEN
        PERFORM pg_advisory_xact_lock(${PROBE}); PERFORM pg_sleep(0.6);
      END IF; RETURN NEW; END $$`);
    await db.pool.query(`SELECT setval('import_resume_once', 1, false)`);
    await db.pool.query(
      `CREATE OR REPLACE TRIGGER import_resume_probe BEFORE INSERT ON ${table}
         FOR EACH ROW EXECUTE FUNCTION import_resume_probe()`,
    );
    const first = worker();
    const answer = S.asAccount(uid, () => runImport(uid, source, input));
    answer.catch(() => {});
    await until(async () =>
      db.get(
        `SELECT 1 AS there FROM pg_locks WHERE locktype = 'advisory' AND objid = ${PROBE} AND granted
            AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
      ),
    );
    assert.equal(
      Number((await db.get('SELECT is_called::int AS v FROM import_resume_once')).v),
      1,
      'stopped in the row',
    );
    await first.stop(5000);
    const left = await db.get(`SELECT status FROM jobs WHERE user_id = $1 ORDER BY id DESC LIMIT 1`, [uid]);
    const second = worker();
    try {
      return { ...(await answer), leftAs: left.status };
    } finally {
      await second.stop();
      await db.pool.query(`DROP TRIGGER import_resume_probe ON ${table}`);
    }
  };
  /** @param {string} table @param {string} column @param {string} like */
  const quantities = async (table, column, like) =>
    (
      await db.all(
        `SELECT ${column} AS n, sum(quantity)::int AS q FROM ${table}
          WHERE user_id = $1 AND ${column} LIKE $2 GROUP BY 1 ORDER BY 1`,
        [uid, like],
      )
    ).map((/** @type {{ n: string, q: number }} */ r) => `${r.n} ${r.q}`);
  /** @param {string} prefix */
  const each = prefix => Array.from({ length: ROWS }, (_, i) => `${prefix}${i + 1}`);

  for (const kind of [
    { name: 'parts', table: 'part_acquisitions', column: 'part_number', source: 'parts_csv', prefix: 'rsp' },
    { name: 'minifigs', table: 'minifig_acquisitions', column: 'fig_number', source: 'minifigs_csv', prefix: 'fig-rs' },
  ]) {
    await t.test(`${kind.name}: every row is booked once, and the undo takes back all of them`, async () => {
      const numbers = each(kind.prefix);
      const color = kind.name === 'parts' ? ',color_id' : '';
      const text = `${kind.column}${color},quantity,unit_price\n${numbers
        .map(n => `${n}${color ? ',5' : ''},2,1.50`)
        .join('\n')}\n`;
      const r = await acrossRestart(kind.table, `NEW.${kind.column} = '${numbers[2]}'`, kind.source, { text });
      assert.deepEqual(
        await quantities(kind.table, kind.column, `${kind.prefix}%`),
        numbers.map(n => `${n} 2`),
      );
      assert.deepEqual([r.added, r.updated, r.errors], [ROWS, 0, 0], 'the report covers both halves');
      assert.equal(r.leftAs, 'pending', 'the first worker left the rest to the second');
      const undone = await S.asAccount(uid, () => services.collection.undoCsvImport(uid, r.import_id));
      assert.equal(undone.removed, ROWS);
      assert.deepEqual(await quantities(kind.table, kind.column, `${kind.prefix}%`), []);
    });
  }

  /** A job as an interrupted worker hands it back. @param {object} payload @param {object | null} result */
  const handedBack = async (payload, result) =>
    String(
      (
        await db.get(
          `INSERT INTO jobs (type, payload, user_id, status, max_attempts, result, due_at)
           VALUES ('csv_import', $1, $2, 'pending', 1, $3, now() + interval '1 hour') RETURNING id`,
          [JSON.stringify({ user_id: uid, ...payload }), uid, result && JSON.stringify(result)],
        )
      ).id,
    );
  /** What the job leaves behind once a worker ran it. @param {string} id */
  const outcome = async id => {
    await db.run('UPDATE jobs SET due_at = now() WHERE id = $1', [id]);
    const w = worker();
    try {
      await until(async () => (await db.get('SELECT status FROM jobs WHERE id = $1', [id])).status === 'done');
      return (await db.get('SELECT result FROM jobs WHERE id = $1', [id])).result;
    } finally {
      await w.stop();
    }
  };
  /** @param {string} run @param {number | null} row */
  const entry = (run, row) =>
    db.run(
      `INSERT INTO import_journal (user_id, owner_id, run_id, source, item, quantity, created, row_no)
       VALUES ($1, $1, $2, 'parts_csv', '{"part_number":"rso1","color_id":5}', 2, true, $3)`,
      [uid, run, row],
    );

  await t.test('another import keeps the entries of a waiting one', async () => {
    const waiting = await handedBack({ source: 'parts_csv', input: { text: 'part_number\nrso1\n' } }, null);
    await entry(waiting, 0);
    await entry('999999998', 0);
    const { forgetOtherRuns } = _req('src/collection/repository/importJournal.js');
    await S.asAccount(uid, () => forgetOtherRuns(S.testAccess(), uid, '999999999'));
    const left = await db.all('SELECT run_id FROM import_journal WHERE user_id = $1', [uid]);
    assert.deepEqual(left, [{ run_id: waiting }]);
  });

  await t.test('entries of a version that did not count rows end the import instead of doubling it', async () => {
    const text = 'part_number,color_id,quantity\nrso1,5,2\nrso2,5,2\n';
    const id = await handedBack({ source: 'parts_csv', input: { text } }, null);
    await entry(id, null);
    assert.equal((await outcome(id)).domainError?.code, 'import_partly_written');
    assert.deepEqual(await quantities('part_acquisitions', 'part_number', 'rso%'), []);
  });

  const parts = each('rsx');
  for (const n of parts) await db.run('INSERT INTO part_catalog (part_number, part_name) VALUES ($1, $1)', [n]);
  const xml = `<INVENTORY>${parts
    .map(n => `<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>${n}</ITEMID><MINQTY>2</MINQTY><MAXPRICE>1.5</MAXPRICE></ITEM>`)
    .join('')}</INVENTORY>`;
  const input = { xml, fileName: 'x.xml', write: true, viaRebrickable: false };

  await t.test('a wanted list stops at the restart and reports what it wrote', async () => {
    const r = await acrossRestart('part_acquisitions', `NEW.part_number = '${parts[1]}'`, 'wanted_xml', input);
    assert.equal(r.aborted, true, JSON.stringify(r));
    assert.equal(r.leftAs, 'done');
    assert.equal(r.created, 2);
    assert.deepEqual(await quantities('part_acquisitions', 'part_number', 'rsx%'), [`${parts[0]} 2`, `${parts[1]} 2`]);
  });

  await t.test('a wanted list that was handed back while writing is not written again', async () => {
    const id = await handedBack({ source: 'wanted_xml', input }, { started: true });
    assert.equal((await outcome(id)).domainError?.code, 'import_partly_written');
    assert.deepEqual(await quantities('part_acquisitions', 'part_number', 'rsx%'), [`${parts[0]} 2`, `${parts[1]} 2`]);
  });
});
