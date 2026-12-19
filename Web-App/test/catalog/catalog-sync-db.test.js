/**
 * The catalog follow-up (src/catalogSync/catalogSync.ts): sets of the Rebrickable CSV without a parts
 * list get one from their newest inventory, with part images on disk; manually entered parts get the
 * image of their chosen color. Downloads and the part lookup are replaced (testSources).
 *
 * Counter-checks (08.12.2026), each alone in catalogSync.ts:
 *   A  in partImageFile() `if (fs.existsSync(dest)) return rel` removed → red: “an image already on
 *      disk is not downloaded again”
 *   B  `p.color_id ?? NO_COLOR` in rememberSetPart replaced by `p.color_id ?? 0` → red: “a set without a
 *      parts list gets the parts of its newest inventory” (the colorless part under color 0)
 *   C  in partImageFile() the check after the download removed (a failed download counts) → red: “a set
 *      without a parts list …” (cs-c with a local image) and “an image already on disk …” (its preview)
 *   D  in backfillPartColorsImages() `if (info?.image_url)` reduced to `if (info)` → red: “a manual part
 *      gets the image of its color” (the image of cs-c is overwritten with null)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData, testSources, testServices, testImageWorker } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const { NO_COLOR } = _req('src/contract/input.js');
const { PART_IMAGES_DIR } = _req('src/infra/appPaths.js');
const { inSystemContext } = _req('src/infra/accountContext.js');

const SET = '99904-1';
const WITHOUT_INVENTORY = '99905-1';
/** @param {string} name */
const imageFile = name => path.join(PART_IMAGES_DIR, name);

function removeImages() {
  for (const f of ['cs-a_99201.jpg', 'cs-b_9999.jpg', 'cs-c_99201.jpg']) fs.rmSync(imageFile(f), { force: true });
}

async function seed() {
  removeImages();
  await db.run('DELETE FROM set_parts WHERE set_number = ANY($1)', [[SET, WITHOUT_INVENTORY]]);
  await db.run('DELETE FROM set_minifigs WHERE set_number = $1', [SET]);
  await db.run(`DELETE FROM part_color_catalog WHERE part_number LIKE 'cs-%'`);
  await db.run(`DELETE FROM part_catalog WHERE part_number LIKE 'cs-%'`);
  await db.run('DELETE FROM rb_inventory_parts WHERE inventory_id = 99904');
  await db.run('DELETE FROM rb_inventories WHERE id = 99904');
  await db.run(`DELETE FROM rb_sets WHERE set_num = ANY($1)`, [[SET, WITHOUT_INVENTORY, 'fig-990004']]);
  await db.run(`DELETE FROM rb_parts WHERE part_num LIKE 'cs-%'`);
  await db.run('DELETE FROM rb_colors WHERE id = 99201');
  await db.run(`INSERT INTO rb_sets (set_num, name) VALUES ($1, 'Sync set'), ($2, 'No inventory')`, [
    SET,
    WITHOUT_INVENTORY,
  ]);
  await db.run(
    `INSERT INTO rb_sets (set_num, name, set_img_url) VALUES ('fig-990004', 'Sync figure', 'https://cdn/f.png')`,
  );
  await db.run(`INSERT INTO rb_colors (id, name, rgb) VALUES (99201, 'Testrot', 'C91A09')`);
  await db.run(`INSERT INTO rb_parts (part_num, name, part_img_url) VALUES
    ('cs-a', 'Brick A', 'https://cdn.rebrickable.com/cs-a.jpg'), ('cs-b', 'Brick B', 'https://cdn.rebrickable.com/cs-b.jpg'),
    ('cs-c', 'Brick C', 'https://cdn.rebrickable.com/cs-c.jpg'), ('cs-d', 'Brick D', NULL)`);
  await db.run('INSERT INTO rb_inventories (id, set_num, version) VALUES (99904, $1, 1)', [SET]);
  await db.run(`INSERT INTO rb_inventory_parts (inventory_id, part_num, color_id, quantity, is_spare) VALUES
    (99904, 'cs-a', 99201, 4, false), (99904, 'cs-b', NULL, 1, false), (99904, 'cs-c', 99201, 1, false),
    (99904, 'cs-d', 99201, 2, false), (99904, 'cs-spare', 99201, 1, true), (99904, 'fig-990004', NULL, 2, false)`);
}

test('catalog follow-up', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  t.after(() => db.pool.end().catch(() => {}));
  t.after(removeImages);
  await seed();
  const d = testServices();
  /** @type {string[]} */
  const downloads = [];
  /** @type {string[]} */
  const previews = [];
  testImageWorker(t, { createPreview: async (/** @type {string} */ rel) => previews.push(rel) });

  await t.test('a set without a parts list gets the parts of its newest inventory', async t2 => {
    // cs-b is already on disk; cs-c fails to download; cs-d has no image at all.
    fs.mkdirSync(PART_IMAGES_DIR, { recursive: true });
    fs.writeFileSync(imageFile('cs-b_9999.jpg'), 'already here');
    testSources(t2, {
      downloadFile: async (/** @type {string} */ url, /** @type {string} */ dest) => {
        downloads.push(url);
        if (url.endsWith('cs-c.jpg')) throw new Error('CDN refused');
        fs.writeFileSync(dest, 'image');
      },
    });
    await d.catalogSync.syncAllMissing();
    const rows = await db.all(
      `SELECT part_number, color_id, quantity, part_name, color_name, image_local FROM set_parts_catalog
        WHERE set_number = $1 AND part_number LIKE 'cs-%' ORDER BY part_number`,
      [SET],
    );
    assert.deepEqual(rows, [
      {
        part_number: 'cs-a',
        color_id: 99201,
        quantity: 4,
        part_name: 'Brick A',
        color_name: 'Testrot',
        image_local: '/images/parts/cs-a_99201.jpg',
      },
      {
        part_number: 'cs-b',
        color_id: NO_COLOR,
        quantity: 1,
        part_name: 'Brick B',
        color_name: null,
        image_local: '/images/parts/cs-b_9999.jpg',
      },
      {
        part_number: 'cs-c',
        color_id: 99201,
        quantity: 1,
        part_name: 'Brick C',
        color_name: 'Testrot',
        image_local: null,
      },
      {
        part_number: 'cs-d',
        color_id: 99201,
        quantity: 2,
        part_name: 'Brick D',
        color_name: 'Testrot',
        image_local: null,
      },
    ]);
    const figs = await db.all('SELECT fig_number, quantity, fig_name FROM set_minifigs_catalog WHERE set_number = $1', [
      SET,
    ]);
    assert.deepEqual(figs, [{ fig_number: 'fig-990004', quantity: 2, fig_name: 'Sync figure' }]);
    const none = await db.get('SELECT COUNT(*)::int AS n FROM set_parts WHERE set_number = $1', [WITHOUT_INVENTORY]);
    assert.equal(none.n, 0, 'a set without inventory stays without a list');
  });

  await t.test('an image already on disk is not downloaded again', () => {
    assert.deepEqual(downloads.sort(), [
      'https://cdn.rebrickable.com/cs-a.jpg',
      'https://cdn.rebrickable.com/cs-c.jpg',
    ]);
    assert.deepEqual(previews, ['/images/parts/cs-a_99201.jpg'], 'a preview only for a fresh download');
  });

  await t.test('a failed download leaves the part without a local image', () => {
    assert.equal(fs.existsSync(imageFile('cs-c_99201.jpg')), false);
  });

  await t.test('a set that has its list is not touched again', async t2 => {
    testSources(t2, {
      downloadFile: async (/** @type {string} */ url) => {
        downloads.push(url);
      },
    });
    const before = downloads.length;
    await d.catalogSync.syncAllMissing();
    assert.equal(downloads.length, before);
  });

  await t.test('a manual part gets the image of its color', async t2 => {
    await db.run(`DELETE FROM users WHERE username = 'catalog_sync_test'`);
    const uid = (
      await db.get(`INSERT INTO users (username, password_hash) VALUES ('catalog_sync_test', 'x') RETURNING id`)
    ).id;
    await db.run(
      `INSERT INTO parts (user_id, part_number, color_id, source) VALUES
      ($1, 'cs-a', 99201, 'manual'), ($1, 'cs-c', 99201, 'manual'), ($1, 'cs-d', 99201, 'set'), ($1, 'cs-b', 0, 'manual')`,
      [uid],
    );
    /** @type {string[]} */
    const asked = [];
    testSources(t2, {
      lookupPart: async (/** @type {string} */ part, /** @type {string} */ color) => {
        asked.push(`${part}|${color}`);
        return part === 'cs-a' ? { image_url: 'https://cdn.rebrickable.com/cs-a-red.jpg' } : { image_url: null };
      },
    });
    await inSystemContext('test', () => d.catalogSync.backfillPartColorsImages());
    assert.deepEqual(asked, ['cs-a|99201', 'cs-c|99201'], 'only manual parts with a color');
    const images = await db.all(
      `SELECT part_number, image_url FROM part_color_catalog WHERE part_number IN ('cs-a', 'cs-c') AND color_id = 99201
        ORDER BY part_number`,
    );
    assert.deepEqual(images, [
      { part_number: 'cs-a', image_url: 'https://cdn.rebrickable.com/cs-a-red.jpg' },
      { part_number: 'cs-c', image_url: 'https://cdn.rebrickable.com/cs-c.jpg' },
    ]);
  });
});
