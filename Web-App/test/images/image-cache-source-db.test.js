/**
 * The image folder applies to all accounts: what lies there under a part or
 * set number is seen by all. Hence the server only fetches images from
 * addresses in the catalog that come from a verified source — never from one
 * a client sends along or typed in.
 *
 * Counter-checks (measured on 30.10.2026):
 *   A  imagesFromCatalog() no longer resets the client's image_url/image_local
 *      → red: “the client's local path stays” and
 *      “the client's image address is fetched”
 *   B  (03.11.2026) the catalog's part image query additionally reads part_color_custom → red:
 *      “a typed-in address is stored for everyone”
 *   C  setNumberFromImageAddress() again with the old, unanchored
 *      pattern on the whole address → red: “…?/media/sets/10294-1.jpg yields
 *      a set number”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { EventEmitter } = require('node:events');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('../helpers/db');
const db = testData();

const T = `bq${process.pid}`;
const GOOD = `https://cdn.rebrickable.com/media/parts/${T}-gut.jpg`;
const EVIL = `https://cdn.rebrickable.com/media/parts/${T}-BOESE.jpg`;
const TAPPED = `https://cdn.rebrickable.com/media/parts/${T}-getippt.jpg`;

/** Intercept https.get: every address is noted and answered with 404.
 * @param {import('node:test').TestContext} t
 */
function intercept(t) {
  const original = https.get;
  /** @type {string[]} */
  const fetched = [];
  /** @type {any} */ (https).get = (
    /** @type {string} */ url,
    /** @type {unknown} */ _opt,
    /** @type {(res: unknown) => void} */ cb,
  ) => {
    fetched.push(String(url));
    const req = /** @type {any} */ (new EventEmitter());
    req.setTimeout = () => req;
    req.destroy = () => {};
    setImmediate(() => {
      const r = /** @type {any} */ (new EventEmitter());
      r.statusCode = 404;
      r.headers = {};
      r.resume = () => {};
      cb(r);
    });
    return req;
  };
  t.after(() => {
    https.get = original;
  });
  return fetched;
}

test('image sources come from the catalog, not from the client', { concurrency: 1 }, async t => {
  try {
    await db.initSchema();
  } catch (e) {
    noDb(t, e);
    return;
  }
  {
    const c = await db.pool.connect();
    try {
      await _req('db/migrate.js').runMigrations(c);
    } finally {
      c.release();
    }
  }
  const { newJobId, pdfFilePath } = _req('src/instructions/pdf/pdfJobs.js');
  const jobId = newJobId(Date.now());
  const cleanUp = async () => {
    await db.run('DELETE FROM part_color_catalog WHERE part_number LIKE $1', [`${T}%`]);
    await db.run('DELETE FROM users WHERE username = $1', [T]);
    await db.run('DELETE FROM jobs WHERE dedupe_key = $1', [`pdf:${jobId}`]);
    require('node:fs').rmSync(pdfFilePath(jobId), { force: true });
  };
  await cleanUp();
  t.after(async () => {
    await cleanUp();
    await db.pool.end().catch(() => {});
  });

  // Verified address in the catalog, typed-in one in an account's own details.
  await db.run(`INSERT INTO part_color_catalog (part_number, color_id, image_url) VALUES ($1, 5, $2)`, [`${T}a`, GOOD]);
  const account = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [T])).id;
  await db.run(`INSERT INTO part_color_custom (user_id, part_number, color_id, image_url) VALUES ($1, $2, 5, $3)`, [
    account,
    `${T}b`,
    TAPPED,
  ]);

  const { imagesFromCatalog, createPdf } = _req('src/instructions/pdf/pdfGeneration.js');
  const fromClient = () => [
    { part_number: `${T}a`, color_id: 5, quantity: 1, image_url: EVIL, image_local: '/images/parts/fremd.jpg' },
    { part_number: `${T}b`, color_id: 5, quantity: 1, image_url: EVIL },
    { part_number: `${T}c`, color_id: 5, quantity: 1, image_url: EVIL, image_local: '/images/parts/fremd.jpg' },
    { part_number: `${T}d`, color_id: 5, quantity: 1, image_url: EVIL },
  ];

  await t.test("the client's details are discarded", async () => {
    const parts = fromClient();
    await imagesFromCatalog(parts);
    assert.equal(parts[0].image_url, GOOD);
    assert.equal(parts[0].image_local, null, 'the local path of the client stays');
    assert.equal(parts[1].image_url, null, 'a typed-in address is stored for everyone');
    assert.equal(parts[2].image_url, null, 'without a catalog row the client address stays');
    assert.equal(parts[2].image_local, null);
  });

  await t.test('only the verified catalog address is fetched', async () => {
    const fetched = intercept(t);
    await createPdf({ job_id: jobId, user_id: 1, sets: [], parts: fromClient() });
    assert.ok(fetched.includes(GOOD), `the catalog address is not fetched: ${fetched}`);
    assert.ok(!fetched.includes(EVIL), 'the image address of the client is fetched');
    assert.ok(!fetched.includes(TAPPED), 'a typed-in address is stored for everyone');
  });
});

test('set number only from a plain Rebrickable set address', () => {
  const { setNumberFromImageAddress: sn } = _req('src/images/http/setImageSource.js');
  assert.equal(sn('https://cdn.rebrickable.com/media/sets/10294-1.jpg'), '10294-1');
  for (const foreign of [
    'https://cdn.rebrickable.com/media/parts/x.png?/media/sets/10294-1.jpg',
    'https://cdn.rebrickable.com/media/parts/x.png#/media/sets/10294-1.jpg',
    'https://cdn.rebrickable.com/media/thumbs/media/sets/10294-1.jpg',
    'https://images.brickset.com/media/sets/10294-1.jpg',
    'https://cdn.rebrickable.com/media/sets/...jpg',
  ])
    assert.equal(sn(foreign), null, `${foreign} results in a set number`);
});
