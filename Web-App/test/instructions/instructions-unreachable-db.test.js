/**
 * “No instructions found” only when a source answered: Brickset out of reach is a failure
 * (the job retries), and the set detail says whether the search is still running or the source
 * could not be reached.
 *
 * Counter-checks (measured 01.12.2026, each alone):
 *   A  in instructionSources() an empty result instead of the InstructionSourcesUnreachable throw → red: “an unreachable source is no “none found””
 *   C  GET /sets/:setNumber/instructions/fetch answers 'none' always → red: “the set detail names the state …”
 *   D  in instructionFetchState() the error_message check dropped → red: “… a failed attempt
 *      reads as unreachable” (pending instead)
 *
 *   E  the isCloudflare line in instructionSources() removed → red: “Cloudflare's block keeps its error …”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const ROOT = path.join(__dirname, '..', '..');
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const inv = require('../helpers/inventory');
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));

const db = S.testData();
const NAME = `instr_offline_${process.pid}`;
const SN = '79901-1';

test('instructions: unreachable source versus none found', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get('INSERT INTO users (username, password_hash, email_verified) VALUES ($1,$2,true) RETURNING id', [
      NAME,
      await bcrypt.hash('Anleitung-offline-1', 4),
    ])
  ).id;
  const clean = () =>
    Promise.all([
      db.run('DELETE FROM jobs WHERE dedupe_key = $1', [`instructions:${SN}`]),
      db.run('DELETE FROM shared_instructions WHERE set_number = $1', [SN]),
    ]);
  t.after(async () => {
    await clean().catch(() => {});
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await clean();
  await inv.catalogSet(db, SN, { name: 'Offline-Testset', year: 2026 });
  await inv.holdsSet(db, uid, SN, 1);

  const source = /** @type {{ error: Error | null }} */ ({ error: null });
  S.testSources(t, {
    brickset: {
      getInstructions: async () => {
        if (source.error) throw source.error;
        // usesFallback false: no further source is asked (no network in the test).
        return { instructions: /** @type {unknown[]} */ ([]), usesFallback: false };
      },
    },
  });
  const ins = _req('src/instructions/instructions.js');

  await t.test('an unreachable source is no “none found”', async () => {
    source.error = new Error('getaddrinfo ENOTFOUND brickset.com');
    await assert.rejects(ins.loadSetInstructions(SN, null), ins.InstructionSourcesUnreachable);
  });

  await t.test("Cloudflare's block keeps its error, the job pauses for it", async () => {
    const block = Object.assign(new Error('Cloudflare 1015'), { isCloudflare: true });
    source.error = block;
    await assert.rejects(ins.loadSetInstructions(SN, null), e => e === block);
  });

  await t.test('a source that answered without instructions: none found', async () => {
    source.error = null;
    assert.equal(await ins.loadSetInstructions(SN, null), 0);
  });

  await t.test('the set detail names the state of the search', async () => {
    const { base } = testServer(_req, { session: { userId: uid, username: NAME }, t });
    const detail = async () => {
      const r = await fetch(`${base}/api/v2/sets/${SN}/instructions/fetch`);
      const body = await r.json();
      assert.equal(r.status, 200, JSON.stringify(body));
      return body.state;
    };
    assert.equal(await detail(), 'none', 'nobody asked yet');
    await S.testServices().instructions.enqueueInstruction(SN);
    assert.equal(await detail(), 'pending', 'the set detail names the state of the search');
    // What the queue writes after a failed attempt (service.failed): the error and a later due date.
    await db.run(
      `UPDATE jobs SET attempts = 1, error_message = 'Anleitungsquelle nicht erreichbar', due_at = NOW() + INTERVAL '5 minutes'
        WHERE dedupe_key = $1`,
      [`instructions:${SN}`],
    );
    assert.equal(await detail(), 'unreachable', '… a failed attempt reads as unreachable');
    await db.run(`UPDATE jobs SET status = 'error' WHERE dedupe_key = $1`, [`instructions:${SN}`]);
    assert.equal(await detail(), 'unreachable', 'the last attempt failed for good');
  });
});
