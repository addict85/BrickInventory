/**
 * Optimistic concurrency of the manual lists (migration 0147): GET carries `version`, PUT and DELETE
 * take it back in If-Match. An offline edit made on an older version must not overwrite a newer
 * change; without If-Match (web, older apps) the last write wins as before. End to end through
 * testServer, the same buildApp as server.ts.
 *
 * Counter-checks (each alone, reverted):
 *   A  `ifMatchOf(req)` dropped from putParts (routes/api/parts.ts) → red
 *      “a stale price edit is refused with the server state” (200, price overwritten).
 *   B  `overwrites()` in src/inventory/editVersion.ts always true → red “a quantity step adds up on any version”.
 *   C  trigger part_acquisitions_entry_version dropped in 0147 → red “every write path moves the version”
 *      (and the stale part edit and delete, whose version no longer moved).
 *   D  `preconditionOk` in src/http/contractRouter.ts reads no header → red at the 400 of
 *      “an unreadable If-Match is a 400” and at the 409s.
 *   E  `ifMatchOf(req)` dropped from the minifig DELETE route → red “a stale minifig delete …”.
 *   F  `stillAt(…)` removed from writeManualPart (src/parts/manualParts.ts) → red “two writers on the same
 *      version …” (both 200: the second passed its check before the first committed).
 *   G  `stillAt(…)` removed from writeManualMinifig (src/minifigs/manualMinifigs.ts) → red “two minifig
 *      writers …” (both 200).
 *   H  `FOR UPDATE` dropped from lockedPartVersion (src/parts/repository/manualParts.ts) → red “part: two
 *      deletes …” (the losing delete adds a second trash entry) and “part: an edit that lands first …”
 *      (the delete answers 200, the edit is gone).
 *   I  the same in lockedMinifigVersion → red at both “fig: …” cases, the same way.
 *   J  `partStillAt(…)` dropped from deletePart (src/collection/deletion.ts) → red at both “part: …” cases.
 *   K  `minifigStillAt(…)` dropped from deleteMinifig → red at both “fig: …” cases.
 *   L  `if (seen === null) return;` back in partStillAt / minifigStillAt → red “…: two deletes without
 *      If-Match …” (the losing delete adds a second trash entry).
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();

test.after(() => db.pool.end().catch(() => {}));

/** An account with one manual part (3 pieces at 1.50) and one manual minifig, and a client for it.
 * @param {import('node:test').TestContext} t
 * @param {string} tag
 */
async function setUp(t, tag) {
  const name = `precond_${tag}_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const { id } = await db.get(
    `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, 'x', true, true) RETURNING id`,
    [name],
  );
  t.after(() => db.run('DELETE FROM users WHERE id = $1', [id]).catch(() => {}));
  await db.run(`INSERT INTO parts (user_id, part_number, color_id, source) VALUES ($1, '3001pc', 5, 'manual')`, [id]);
  await db.run(
    // Bought days ago: an acquisition of today would merge with the one a step adds (one per day).
    `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity, unit_price, condition, created_at)
     VALUES ($1, '3001pc', 5, 3, 1.5, 'N', now() - interval '3 days')`,
    [id],
  );
  await db.run(`INSERT INTO minifigs (user_id, fig_number, source) VALUES ($1, 'fig-pc-1', 'manual')`, [id]);
  await db.run(
    `INSERT INTO minifig_acquisitions (user_id, fig_number, quantity, unit_price, condition) VALUES ($1, 'fig-pc-1', 1, 4, 'N')`,
    [id],
  );
  const token = await _req('src/account/deviceAuth/deviceToken.js').createToken(id, 'precondition probe');
  const { base } = testServer(_req, { t });
  /** @param {string} method @param {string} path @param {{ body?: object, ifMatch?: string, key?: string }} [o] */
  const call = async (method, path, { body, ifMatch, key } = {}) => {
    /** @type {Record<string, string>} */
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    if (ifMatch !== undefined) headers['if-match'] = ifMatch;
    if (key) headers['idempotency-key'] = key;
    const r = await fetch(`${base}/api/v2${path}`, { method, headers, body: body && JSON.stringify(body) });
    return { status: r.status, replay: r.headers.get('idempotent-replay'), body: await r.json() };
  };
  const part = async () =>
    (await call('GET', '/parts/manual')).body.parts.find(
      (/** @type {{ part_number: string; }} */ p) => p.part_number === '3001pc',
    );
  const fig = async () =>
    (await call('GET', '/minifigs/manual')).body.figs.find(
      (/** @type {{ fig_number: string; }} */ f) => f.fig_number === 'fig-pc-1',
    );
  return { id, call, part, fig };
}

test('every write path moves the version', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { id, call, part } = await setUp(t, 'moves');
  const v0 = (await part()).version;
  assert.match(v0, /^\d+$/, 'the list names the version');

  const put = await call('PUT', '/parts/3001pc/5', { body: { quantity_delta: 1 }, ifMatch: `"${v0}"` });
  assert.equal(put.status, 200);
  const v1 = (await part()).version;
  assert.notEqual(v1, v0, 'an edit through the API moves it');
  assert.equal(put.body.version, v1, 'the answer names the version after the edit');

  // A write path that knows nothing about versions (acquisition dialog, CSV import) moves it as well.
  await db.run(
    `UPDATE part_acquisitions SET unit_price = 2 WHERE id = (SELECT min(id) FROM part_acquisitions WHERE user_id = $1)`,
    [id],
  );
  assert.notEqual((await part()).version, v1, 'a direct change of an acquisition moves it');
});

test('a stale price edit is refused with the server state', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { call, part } = await setUp(t, 'stale');
  const seen = (await part()).version;
  // Another device sets the price meanwhile.
  assert.equal((await call('PUT', '/parts/3001pc/5', { body: { quantity: 3, unit_price: 5 } })).status, 200);

  const late = await call('PUT', '/parts/3001pc/5', {
    body: { quantity: 3, quantity_delta: 0, unit_price: 2, condition: 'N' },
    ifMatch: `"${seen}"`,
  });
  assert.equal(late.status, 409);
  assert.equal(late.body.code, 'edit_conflict');
  assert.equal(late.body.current.unit_price, 5, 'the 409 carries the price that stands now');
  assert.equal(late.body.current.version, (await part()).version, 'and the version to try again with');
  assert.equal((await part()).unit_price, 5, 'the newer price stays');

  // Without If-Match (web, older apps) the last write wins as before.
  const old = await call('PUT', '/parts/3001pc/5', { body: { quantity: 3, unit_price: 2 } });
  assert.equal(old.status, 200);
  assert.equal((await part()).unit_price, 2);
});

test('a quantity step adds up on any version', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { call, part } = await setUp(t, 'step');
  const seen = (await part()).version;
  assert.equal((await call('PUT', '/parts/3001pc/5', { body: { quantity_delta: 1 } })).status, 200);
  // The second device saw 3 pieces at 1.50 and adds one; price and condition stand unchanged.
  const step = await call('PUT', '/parts/3001pc/5', {
    body: { quantity: 4, quantity_delta: 1, unit_price: 1.5, condition: 'N' },
    ifMatch: `"${seen}"`,
  });
  assert.equal(step.status, 200, JSON.stringify(step.body));
  assert.equal((await part()).quantity, 5, 'both steps count');
});

test('a replay returns the first answer, not a conflict', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { call, part } = await setUp(t, 'replay');
  const seen = (await part()).version;
  const edit = { body: { quantity: 3, unit_price: 7 }, ifMatch: `"${seen}"`, key: `pc-replay-${process.pid}` };
  const first = await call('PUT', '/parts/3001pc/5', edit);
  assert.equal(first.status, 200);
  // The answer got lost; meanwhile the version moved on (here: by the edit itself).
  const again = await call('PUT', '/parts/3001pc/5', edit);
  assert.deepEqual({ status: again.status, replay: again.replay, body: again.body }, { ...first, replay: 'true' });
});

test('a stale delete is refused, a current one goes through', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { call, part } = await setUp(t, 'delete');
  const seen = (await part()).version;
  assert.equal((await call('PUT', '/parts/3001pc/5', { body: { quantity_delta: 2 } })).status, 200);
  const stale = await call('DELETE', '/parts/3001pc/5', { ifMatch: seen });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.current.quantity, 5);
  const now = await call('DELETE', '/parts/3001pc/5', { ifMatch: stale.body.current.version });
  assert.equal(now.status, 200);
  assert.equal(await part(), undefined);
});

test('a stale minifig delete and edit are refused', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { call, fig } = await setUp(t, 'fig');
  const seen = (await fig()).version;
  assert.equal((await call('PUT', '/minifigs/fig-pc-1', { body: { quantity: 1, unit_price: 9 } })).status, 200);
  const edit = await call('PUT', '/minifigs/fig-pc-1', { body: { quantity: 1, unit_price: 3 }, ifMatch: `"${seen}"` });
  assert.equal(edit.status, 409);
  assert.equal(edit.body.current.unit_price, 9);
  const del = await call('DELETE', '/minifigs/fig-pc-1', { ifMatch: `W/"${seen}"` });
  assert.equal(del.status, 409);
  assert.ok(await fig(), 'the figure stays');
});

test('an unreadable If-Match is a 400', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { call } = await setUp(t, 'bad');
  const r = await call('PUT', '/parts/3001pc/5', { body: { quantity_delta: 1 }, ifMatch: 'yesterday' });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'precondition_invalid');
});

/** Until [n] backends of this database wait for a lock: both requests stand where the race would be.
 * @param {number} n
 */
async function lockWaiters(n) {
  for (let i = 0; i < 200; i++) {
    const { count } = await db.get(
      // pg_locks: pg_stat_activity hides what sessions of other roles (the server's) wait for.
      `SELECT count(DISTINCT pid)::int AS count FROM pg_locks WHERE NOT granted
          AND pid IN (SELECT pid FROM pg_stat_activity WHERE datname = current_database())`,
    );
    if (count >= n) return;
    await new Promise(r => setTimeout(r, 25));
  }
  throw new Error(`fewer than ${n} requests reached their lock`);
}

/**
 * Holds one row in a transaction of its own and starts [requests] one after the other, each once the
 * previous one waits for a lock; then lets go. The first request gets the row first.
 * @param {string} sql
 * @param {unknown[]} params
 * @param {(() => Promise<{ status: number, replay: string | null, body: any }>)[]} requests
 */
async function whileHeld(sql, params, requests) {
  const blocker = await db.pool.connect();
  try {
    await blocker.query('BEGIN');
    assert.equal((await blocker.query(sql, params)).rowCount, 1);
    const answers = [];
    for (const start of requests) {
      answers.push(start());
      await lockWaiters(answers.length);
    }
    await blocker.query('COMMIT');
    return await Promise.all(answers);
  } catch (e) {
    await blocker.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    blocker.release();
  }
}

const HOLD = {
  part: "SELECT 1 FROM parts WHERE user_id = $1 AND part_number = '3001pc' FOR UPDATE",
  fig: "SELECT 1 FROM minifigs WHERE user_id = $1 AND fig_number = 'fig-pc-1' FOR UPDATE",
};
const PATH = { part: '/parts/3001pc/5', fig: '/minifigs/fig-pc-1' };

test('two writers on the same version: one wins, the other gets the conflict', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { id, call, part } = await setUp(t, 'race');
  const seen = (await part()).version;
  // Holding the acquisition makes the first writer wait inside its transaction, after its check; the
  // second has passed its own check by then, on the same version.
  const answers = await whileHeld(
    'SELECT id FROM part_acquisitions WHERE user_id = $1 FOR UPDATE',
    [id],
    [7, 8].map(price => () => call('PUT', PATH.part, { body: { unit_price: price }, ifMatch: `"${seen}"` })),
  );
  const statuses = answers.map(a => a.status).sort();
  assert.deepEqual(statuses, [200, 409], JSON.stringify(answers.map(a => a.body)));
  const won = answers.findIndex(a => a.status === 200);
  const now = await part();
  assert.equal(now.unit_price, [7, 8][won], 'the price of the winner stands');
  assert.equal(answers[1 - won].body.current.unit_price, now.unit_price, 'the loser sees it');
});

test('two minifig writers on the same version: one wins, the other gets the conflict', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { id, call, fig } = await setUp(t, 'figrace');
  const seen = (await fig()).version;
  const answers = await whileHeld(
    'SELECT id FROM minifig_acquisitions WHERE user_id = $1 FOR UPDATE',
    [id],
    [7, 8].map(price => () => call('PUT', PATH.fig, { body: { unit_price: price }, ifMatch: `"${seen}"` })),
  );
  assert.deepEqual(answers.map(a => a.status).sort(), [200, 409], JSON.stringify(answers.map(a => a.body)));
  const won = answers.findIndex(a => a.status === 200);
  const now = await fig();
  assert.equal(now.unit_price, [7, 8][won], 'the price of the winner stands');
  assert.equal(answers[1 - won].body.code, 'edit_conflict');
  assert.equal(answers[1 - won].body.current.unit_price, now.unit_price, 'the loser sees it');
  assert.equal(answers[1 - won].body.current.version, now.version);
});

for (const kind of /** @type {const} */ (['part', 'fig'])) {
  const entry = (/** @type {Awaited<ReturnType<typeof setUp>>} */ s) => (kind === 'part' ? s.part() : s.fig());

  for (const ifMatch of [true, false]) {
    test(`${kind}: two deletes ${ifMatch ? 'on the same version' : 'without If-Match'} put one entry in the trash`, {
      concurrency: 1,
    }, async t => {
      if (!(await dataOrSkip(t, _req))) return;
      const s = await setUp(t, `deldel_${kind}_${ifMatch}`);
      const seen = (await entry(s)).version;
      const del = () => s.call('DELETE', PATH[kind], ifMatch ? { ifMatch: `"${seen}"` } : {});
      const answers = await whileHeld(HOLD[kind], [s.id], [del, del]);
      // The second finds the row gone once it gets it: nothing left to conflict with, so a 404.
      assert.deepEqual(
        answers.map(a => a.status),
        [200, 404],
        JSON.stringify(answers.map(a => a.body)),
      );
      assert.equal(answers[1].body.code, kind === 'part' ? 'part_not_manual' : 'minifig_not_manual');
      assert.equal(await entry(s), undefined);
      const trash = await db.all('SELECT id FROM trash WHERE user_id = $1', [s.id]);
      assert.deepEqual(
        trash.map(r => r.id),
        answers[0].body.trash,
        'one trash entry, from the delete that won',
      );
    });
  }

  test(`${kind}: an edit that lands first refuses the delete made on the same version`, { concurrency: 1 }, async t => {
    if (!(await dataOrSkip(t, _req))) return;
    const s = await setUp(t, `editdel_${kind}`);
    const seen = (await entry(s)).version;
    const [edit, del] = await whileHeld(
      HOLD[kind],
      [s.id],
      [
        () => s.call('PUT', PATH[kind], { body: { unit_price: 6 }, ifMatch: `"${seen}"` }),
        () => s.call('DELETE', PATH[kind], { ifMatch: `"${seen}"` }),
      ],
    );
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal(del.status, 409, JSON.stringify(del.body));
    assert.equal(del.body.code, 'edit_conflict');
    const now = await entry(s);
    assert.equal(now?.unit_price, 6, 'the edit stands');
    assert.equal(del.body.current.unit_price, 6, 'the delete sees it');
    assert.equal(del.body.current.version, now.version, 'and the version to try again with');
  });
}
