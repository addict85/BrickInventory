#!/usr/bin/env node
/**
 * Image diagnostics for ONE set — where does the chain break?
 */
const path = require('node:path');
const fs = require('node:fs');
const https = require('node:https');
const http = require('node:http');

const setNumber = (process.argv[2] || '').trim();
if (!setNumber) {
  console.error('Aufruf: node scripts/ops/diagnose-image.js <set-nummer>   (z.B. 60445-1)');
  process.exit(1);
}

const ROOT = path.join(__dirname, '..', '..');
const dbModule = require(path.join(ROOT, 'dist/db/database.js'));
const db = dbModule.createDb(
  dbModule.dbConfigFromEnvironment(
    require(path.join(__dirname, '..', '..', 'dist', 'src', 'infra', 'config.js')).config(),
  ),
);
const { DATA_DIR } = require(path.join(ROOT, 'dist/src/infra/appPaths.js'));

const row = (/** @type {string} */ k, /** @type {any} */ v) => console.log(`   ${String(k).padEnd(14)} ${v}`);

/** @param {string} url */
function fetchStatus(url) {
  return new Promise(r => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(
      url,
      {
        timeout: 10000,
        headers: {
          // The same headers as the image proxy — otherwise one measures the
          // CDN's bot detection instead of the image's availability.
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
          Referer: 'https://rebrickable.com/',
          Accept: 'image/webp,image/apng,image/*,*/*;q=0.8',
        },
      },
      res => {
        let n = 0;
        res.on('data', c => {
          n += c.length;
        });
        res.on('end', () => r({ status: res.statusCode, type: res.headers['content-type'], bytes: n }));
      },
    );
    req.on('timeout', () => {
      req.destroy();
      r({ status: 'timeout' });
    });
    req.on('error', e => r({ status: 'error: ' + e.message }));
  });
}

/** @param {Array<{ username?: string, user_id: number, image_url?: string, image_local?: string }>} rows */
function reportAccounts(rows) {
  console.log('1. Holdings per account (image fields from the catalog):');
  if (!rows.length) console.log('   ⚠️  No account owns this set.');
  for (const r of rows) {
    console.log(`   ── ${r.username || r.user_id}`);
    row('image_url', r.image_url || '∅ empty');
    row('image_local', r.image_local || '∅ empty');
  }
}

/** @param {{ name?: string, image_url?: string, image_local?: string } | undefined} cat */
function reportCatalog(cat) {
  console.log('\n2. set_catalog (across accounts):');
  if (!cat) {
    console.log('   ⚠️  No catalog entry; then the fallback cannot deliver anything either.');
    return;
  }
  row('name', cat.name || '∅');
  row('image_url', cat.image_url || '∅ empty');
  row('image_local', cat.image_local || '∅ empty');
}

/** @param {string | null} local */
function reportFiles(local) {
  console.log('\n4. Files on disk:');
  if (!local) {
    console.log('   (no local address stored)');
    return;
  }
  const abs = path.join(DATA_DIR, local.replace(/^\//, ''));
  const orig = abs.replace(/_thumb(\.[^.]+)$/, '$1');
  const thumb = orig.replace(/(\.[^.]+)$/, '_thumb$1');
  /** @type {Array<[string, string]>} */
  const pairs = [
    ['original', orig],
    ['preview', thumb],
  ];
  for (const [was, p] of pairs) {
    const st = fs.existsSync(p) ? fs.statSync(p) : null;
    row(was, st ? `${p}  (${st.size} bytes)` : `MISSING: ${p}`);
  }
  console.log('   Note: if only the preview is missing, the route delivers the');
  console.log('   original instead; that is NOT an error.');
}

/** @param {string | null} effective */
async function reportCdn(effective) {
  console.log('\n5. Reachability of the CDN address:');
  if (!effective || effective.startsWith('/')) {
    console.log('   (no external address to check)');
    return;
  }
  const r = await fetchStatus(effective);
  row('address', effective);
  row('response', `${r.status}${r.type ? '  ' + r.type : ''}${r.bytes ? '  ' + r.bytes + ' bytes' : ''}`);
  if (r.status === 404) {
    console.log('   ⚠️  404: the stored address points nowhere. For brand-new sets this is');
    console.log('   often the guessed BrickLink fallback from clients/bricklink.ts');
    console.log('   (img.bricklink.com/ItemImage/SN/0/<nr>.png), which does not exist there yet.');
  } else if (r.status === 200) {
    console.log('   ✅ The image is reachable; then the address is NOT the cause,');
    console.log('   the way there is (proxy, login, client cache).');
  }
}

(async () => {
  console.log(`\n═══ Image diagnosis for ${setNumber} ═══\n`);

  // ── 1. The accounts' rows ───────────────────────────────────────────────────
  // Since migration 0033 the image fields are in the catalog, and all rows thus carry the same
  // value. The list here still answers "which accounts hold the set?".
  const rows = await db.all(
    `SELECT s.user_id, u.username, c.image_url, c.image_local
       FROM sets s
       LEFT JOIN set_catalog c ON c.set_number = s.set_number
       LEFT JOIN users u ON u.id = s.user_id
      WHERE s.set_number = $1 ORDER BY s.user_id`,
    [setNumber],
  );
  reportAccounts(rows);

  // ── 2. The shared catalog ───────────────────────────────────────────────────
  const cat = await db.get(
    `SELECT rs.name, c.image_url, c.image_local
       FROM set_catalog c JOIN rb_sets rs ON rs.set_num = c.set_number WHERE c.set_number = $1`,
    [setNumber],
  );
  reportCatalog(cat);

  // ── 3. What the API makes of it ─────────────────────────────────────────────
  const effective = rows[0]?.image_url || cat?.image_url || null;
  const local = rows[0]?.image_local || cat?.image_local || null;
  console.log('\n3. What the API delivers (COALESCE):');
  row('image_local', local || '∅ empty');
  row('image_url', effective || '∅ empty');
  if (!local && !effective) {
    console.log('   ⚠️  BOTH empty: the clients have nothing to show. That is the cause.');
  }

  reportFiles(local);
  await reportCdn(effective);

  console.log('');
  await db.pool.end();
})().catch(e => {
  console.error('Abbruch:', e.message);
  process.exit(1);
});
