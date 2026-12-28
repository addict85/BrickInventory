/**
 * Images are stored locally in the BACKGROUND — the request computes nothing.
 *
 * Counter-check: in src/management/jobMonitor.ts queue fixed to 0 → red “the tile "image download (CDN)" shows the catalog queue”.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

// Intercept download and downscaling — what counts here is WHEN they are called,
// not what they do.
let loaded = 0,
  shrunk = 0;

const { buildAndRequire, testData, testImageWorker } = require('../helpers/sources');
const _req = buildAndRequire();
testImageWorker(null, {
  loadSetImage: async () => {
    loaded++;
    return '/images/sets/test.jpg';
  },
  createPreview: async () => {
    shrunk++;
    return true;
  },
});
const { dataOrSkip, noDb } = require('../helpers/db');
const { emptyQueue } = require('../helpers/image-queue');
const { testServer } = require('../helpers/server');
const { adminWithFactor } = require('../helpers/admin');
const db = testData();

test('the request takes a note, the job stores', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req, { runMigrate: false }))) return;
  // The queue must be emptied BEFORE use, not only the own
  // prefix — otherwise the batch takes the rows of a predecessor. Rationale
  // and reproduction in helpers/image-queue.js.
  await emptyQueue(db);

  const IQ = _req('src/images/imageDemandRun.js');
  const { rememberUsed, writeBuffer, BATCH } = _req('src/images/imageDemand.js');
  await IQ.setUpImageDemand();
  const PREFIX = `TQ${process.pid}`;
  const route = async () => db.run(`DELETE FROM image_wanted WHERE set_number LIKE $1`, [PREFIX + '%']).catch(() => {});
  await route();

  try {
    await t.test('duplicate notes count once', async () => {
      // When scrolling the same image comes by several times. Without deduplication
      // it would stand several times in the queue and be fetched several times.
      for (let i = 1; i <= 25; i++)
        rememberUsed(`https://cdn.rebrickable.com/media/sets/${PREFIX}_${i}.jpg`, `${PREFIX}_${i}`);
      rememberUsed(`https://cdn.rebrickable.com/media/sets/${PREFIX}_1.jpg`, `${PREFIX}_1`);
      // Since an earlier round it is BUFFERED: rememberUsed() no longer writes anything
      // itself — one INSERT per image request drained the connection pool. The
      // writing runs on a timer; triggered by hand here.
      await writeBuffer();
      const n = (await db.get(`SELECT COUNT(*)::int c FROM image_wanted WHERE set_number LIKE $1`, [PREFIX + '%'])).c;
      assert.equal(n, 25, `${n} notes instead of 25`);
    });

    await t.test('the job works in batches, not everything at once', async () => {
      // The point of the matter: on weak hardware the whole backlog must not
      // be computed in one go.
      // The batch size stands in the source (: raised from 5 to 20
      // after the CPU causes were fixed). The test reads it …
      const stack = BATCH;
      assert.ok(stack > 0, '„STAPEL“ not found');
      const prior = loaded;
      const n1 = (await IQ.processBatch()).total;
      assert.ok(n1 > 0 && n1 <= stack, `${n1} images in one pass at „STAPEL“ = ${stack} — the limit does not apply`);
      assert.ok(n1 < 25, 'The whole backlog was computed in one go');
      assert.equal(loaded - prior, n1, 'more images were fetched than processed');
      assert.equal(shrunk, loaded, 'every fetched image has a preview');
    });

    await t.test('at the end no note remains', async () => {
      for (let i = 0; i < 5; i++) await IQ.processBatch();
      const n = (await db.get(`SELECT COUNT(*)::int c FROM image_wanted WHERE set_number LIKE $1`, [PREFIX + '%'])).c;
      assert.equal(n, 0, `${n} notes left`);
    });
  } finally {
    await route();
    // Do NOT close the pool here: the tile test further below still needs it.
    // It closes as the last DB test.
  }
});

test('the tile "image download (CDN)" shows the catalog queue', { concurrency: 1 }, async t => {
  try {
    await db.initSchemaOnce();
  } catch (e) {
    noDb(t, e);
    return;
  }
  // The queue must be emptied BEFORE use, not only the own
  // prefix — otherwise the batch takes the rows of a predecessor. Rationale
  // and reproduction in helpers/image-queue.js.
  await emptyQueue(db);

  const USER = `ka-${process.pid}`;
  await db.run(`DELETE FROM users WHERE username=$1`, [USER]);
  await db.run(`INSERT INTO users (username,password_hash,is_admin) VALUES ($1,'x',true)`, [USER]);
  const uid = (await db.get(`SELECT id FROM users WHERE username=$1`, [USER])).id;

  await adminWithFactor(_req, uid);
  const { base, srv } = testServer(_req, { session: { userId: uid, isAdmin: 1 }, t });
  const tile = async () => (await (await fetch(`${base}/api/v2/admin/jobs`)).json()).jobs?.imgDl;
  const codes = (/** @type {{ sub_parts: { code: string }[] }} */ t) => t.sub_parts.map(p => p.code);

  try {
    await db.run(`DELETE FROM image_wanted`);
    const empty = await tile();
    assert.ok(empty, 'The tile is missing in the response');
    assert.equal(empty.queue, 0);
    assert.ok(!codes(empty).includes('catalog_queue'), 'Without a queue the tile should not talk about catalog images');

    await db.run(`INSERT INTO image_wanted (url,set_number)
                  SELECT 'https://x/'||g||'.jpg', 'KA'||g FROM generate_series(1,137) g`);
    const full = await tile();
    assert.equal(full.queue, 137, 'The queue is not counted');
    assert.deepEqual(
      full.sub_parts.find((/** @type {{ code: string; }} */ p) => p.code === 'catalog_queue'),
      { code: 'catalog_queue', values: { n: 137 } },
      'The number is not in the text of the tile',
    );
    // “stock" must stand next to it — otherwise one does not know what the
    // OTHER number refers to.
    assert.equal(full.sub_parts[0].ago, 'holding', 'Without this label the two numbers cannot be told apart');
    // “running" now means: has done something recently
    await db.run(`DELETE FROM run_state WHERE key='imgqueue_last_run'`);
    await db.run(`DELETE FROM run_state WHERE key='imgredl_status'`);
    await _req('src/management/tiles.js')
      .imgDlReset()
      .catch(() => {});
    _req('src/images/imageDemandRun.js').lastRun.time = null;
    const withoutRun = await tile();
    assert.equal(withoutRun.status, 'idle', 'Without a pass the tile must not report activity');
    assert.ok(codes(withoutRun).includes('never_ran'), 'The tile hides that the job has not run yet');

    // And after a pass it reports operation. What is meant is the TICK —
    // there the state is stored for the other worker processes.
    await _req('src/images/imageDemandRun.js').runTick();
    const afterRun = await tile();
    assert.equal(afterRun.status, 'running', 'After a pass the tile must report activity');
    assert.ok(afterRun.queue_last_run, 'The time of the last pass is missing');
    // And the bar must not stand at 100 % while something is still pending.
    assert.ok(full.total >= 137, `total=${full.total} does not contain the queue`);

    // A STUCK “running" is not operation
    await db.run(`DELETE FROM run_state WHERE key='imgqueue_last_run'`);
    _req('src/images/imageDemandRun.js').lastRun.time = null;
    await _req('src/management/tiles.js')
      .imgDlReset()
      .catch(() => {});
    assert.notEqual(
      (await tile()).status,
      'running',
      'Precondition violated: without a follow-up there must be no activity here',
    );

    /** @param {number} at */
    const redeliver = async at =>
      db.run(
        `INSERT INTO run_state (key, value) VALUES ('imgredl_status',$1)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [JSON.stringify({ running: true, phase: 'scanning', at })],
      );

    await redeliver(Date.now());
    const fresh = await tile();
    assert.equal(fresh.status, 'running', 'A FRESH follow-up must still count as activity');

    await redeliver(Date.now() - 10 * 60_000);
    const previous = await tile();
    assert.notEqual(
      previous.status,
      'running',
      'A ten-minute-old state still counts as activity — then the ' +
        'tile stays on „läuft“ forever after an aborted run.',
    );
    await db.run(`DELETE FROM run_state WHERE key='imgredl_status'`);
  } finally {
    await db.run(`DELETE FROM image_wanted`).catch(() => {});
    await db.run(`DELETE FROM users WHERE username=$1`, [USER]).catch(() => {});
    await new Promise(r => srv.close(r));
    // Last test with database in this file.
    await db.pool.end().catch(() => {});
  }
});

test('the job also reports pure skips', () => {
  // The owner's finding
  const { message } = _req('src/images/imageDemandRun.js');
  const onlySkipped = {
    fetched: 0,
    preview: 0,
    skipped: 10,
    total: 10,
    notLoaded: 0,
    noPreview: 0,
    knownMissing: 0,
    withoutNumber: 0,
    setAside: 0,
    work: 0,
  };
  const text = message(onlySkipped);
  assert.match(text, /10 processed/, 'A pass with nothing but skips does not name its number');
  assert.match(
    text,
    /10 already present/,
    'The message does not name the skips — then one does not know whether the ' + 'job is working or only idling',
  );
});

test('the note carries the set number from the image address', () => {
  assert.equal(
    _req('src/images/http/setImageSource.js').setNumberFromImageAddress(
      'https://cdn.rebrickable.com/media/sets/10294-1.jpg',
    ),
    '10294-1',
    'The set number is not read from the address',
  );
});
