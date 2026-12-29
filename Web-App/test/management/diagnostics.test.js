/**
 * The admin probes (src/management/diagnostics.ts) with a recorded context: the image probe's
 * address checks and variants, the price probe with failing parts, and the findings for an
 * empty tile from database rows and files on disk.
 *
 * Counter-checks (19.12.2026, each alone, then reverted):
 *   A  imageProbe() without the host check → red “the image probe refuses …”
 *   B  imageKind() without the PNG case → red “every variant is reported …” (unknown)
 *   C  the probe with a user agent of its own again (VARIANTS) → red “the probe sends the proxy’s headers …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'diag-'));
process.env.APP_ROOT = ROOT;
const _req = require('../helpers/sources').buildAndRequire();
const dist = (/** @type {string} */ rel) => require(path.join(__dirname, '..', '..', 'dist', rel));
const { imageProbe, priceProbe, imageDiagnostics } = dist('src/management/diagnostics.js');
const { SET_IMAGES_DIR } = _req('src/infra/appPaths.js');
const { proxyCachePathFor } = dist('src/images/images.js');
const { recording } = require('../helpers/https-recording');
const { buildSources } = dist('src/externalSources/sources.js');
const { FetchError } = dist('src/infra/fetch.js');

test.after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);

/** An answer of openImage: status, head and a body stream (optionally breaking off). */
const answer = (/** @type {number} */ status, /** @type {Buffer} */ body, head = {}, broken = false) => ({
  status,
  head,
  stream: () =>
    broken
      ? new Readable({
          read() {
            this.push(body);
            this.destroy(new Error('reset'));
          },
        })
      : Readable.from([body]),
});

test('the image probe refuses foreign and non-HTTPS addresses before fetching', async () => {
  const k = { externalSources: { sources: { openImage: () => assert.fail('fetched') } } };
  await assert.rejects(imageProbe(k, 'http://cdn.rebrickable.com/a.jpg'), { code: 'url_missing_https' });
  await assert.rejects(imageProbe(k, 'https://'), { code: 'url_invalid' });
  await assert.rejects(imageProbe(k, 'https://intern.local/a.jpg'), {
    code: 'host_not_allowed',
    vars: { host: 'intern.local' },
  });
});

test('every variant is reported with status, headers, errors and a broken stream', async () => {
  /** @type {string[]} */
  const seen = [];
  const openImage = async (/** @type {string} */ _url, /** @type {any} */ o) => {
    const h = o.headers;
    if (h['Accept-Encoding'] === 'identity') return answer(200, PNG, {});
    if (h.Referer) {
      seen.push('referer');
      return answer(200, JPEG, {
        'content-type': 'image/jpeg',
        'content-length': '7',
        'content-encoding': 'gzip',
        server: 'cdn',
        'cf-ray': 'abc',
      });
    }
    if (h['User-Agent']) throw new FetchError('time_limit', 'too slow');
    return answer(403, Buffer.from('<html>'), {}, true);
  };
  const r = await imageProbe({ externalSources: { sources: { openImage } } }, 'https://cdn.rebrickable.com/a.jpg');
  const [withRef, without, bare] = r.probes;
  assert.deepEqual(
    [withRef.status, withRef.content_type, withRef.content_encoding, withRef.bytes, withRef.cf_ray, withRef.truncated],
    [200, 'image/jpeg', 'gzip', 7, 'abc', undefined],
  );
  assert.deepEqual([without.error, without.code], ['too slow', 'time_limit']);
  assert.deepEqual([bare.status, bare.truncated, bare.content_type, bare.server], [403, true, null, null]);
  assert.deepEqual(r.body_check, {
    status: 200,
    content_encoding: null,
    first_bytes_hex: '89 50 4e 47 0d 0a',
    looks_like: 'PNG',
  });
  assert.deepEqual(r.cache, { original: null, thumb: null });
  assert.deepEqual(seen, ['referer']);
});

test('the probe sends the proxy’s headers, with the operator’s user agent when one is set', async () => {
  const url = 'https://cdn.rebrickable.com/a.jpg';
  /** @param {string | null} own */
  const probed = async own => {
    const sources = buildSources(
      {},
      () => true,
      () => own,
    );
    const agents = async (/** @type {() => Promise<unknown>} */ fetches) =>
      (await recording(fetches)).map(c => c.options.headers['User-Agent']);
    const [proxy] = await agents(() => sources.openImage(url, { maxBytes: 1 }).catch(() => {}));
    return { proxy, probes: await agents(() => imageProbe({ externalSources: { sources } }, url)) };
  };
  const plain = await probed(null);
  assert.ok(plain.proxy);
  assert.deepEqual(plain.probes, [plain.proxy, plain.proxy, undefined, plain.proxy]);
  assert.deepEqual((await probed('Betreiber/1.0')).probes, Array(4).fill('Betreiber/1.0'));
});

test('the body check names gzip, HTML and unknown bytes, and a failed fetch', async () => {
  const kinds = [];
  for (const body of [Buffer.from([0x1f, 0x8b, 8]), Buffer.from('<!DOCTYPE html>'), Buffer.from('xyz'), JPEG]) {
    const openImage = async () => answer(200, body);
    kinds.push(
      (await imageProbe({ externalSources: { sources: { openImage } } }, 'https://cdn.rebrickable.com/b.jpg'))
        .body_check.looks_like,
    );
  }
  assert.deepEqual(kinds, ['gzip (compressed!)', 'HTML/XML instead of an image', 'unknown', 'JPEG']);
  const failing = async () => {
    throw new Error('refused');
  };
  const r = await imageProbe(
    { externalSources: { sources: { openImage: failing } } },
    'https://cdn.rebrickable.com/c.jpg',
  );
  assert.deepEqual(r.body_check, { error: 'refused' });
  assert.equal(r.probes[0].code, undefined);
});

/** A context for priceProbe; `o` replaces parts. */
function priceContext(o = {}) {
  const now = Date.UTC(2026, 11, 19);
  return {
    clock: { now: () => now },
    management: {
      sampleSet: async () => ({ set_number: '10294-1' }),
      sampleAcquisitions: async () => [{ condition: 'N' }, { condition: 'U' }],
      samplePriceCache: async () => [{ condition: 'U' }],
      samplePriceHistory: async () => /** @type {any[]} */ ([]),
    },
    settings: {
      foreignUserValue: async () => {
        throw new Error('db down');
      },
      globalSetting: async (/** @type {string} */ n) => (n === 'price_cache_ttl' ? 24 : 'EUR'),
      userValue: async () => 'CHF',
    },
    bricklink: {
      catalogEntry: async () => ({ is_gear: true, bl_type: 'NONE', fetched_at: new Date(now - 86_400_000) }),
    },
    finances: {
      priceServiceAccess: async () => ({ service: 'bricklink', access: true }),
      askActiveSetPrice: async (/** @type {string} */ _sn, /** @type {string} */ c) => {
        if (c === 'U') throw new Error('maintenance');
        return { avg_price: '10.00', qty_avg_price: '9.50', guide_used: 'sold' };
      },
      fetchPrice: async () => {
        throw new Error('no price');
      },
    },
    ...o,
  };
}

test('the price probe takes U for one used acquisition and reports every failing part', async () => {
  const r = await priceProbe(priceContext(), 1, '10294-1', true);
  assert.deepEqual(r.degraded, ['currency']);
  assert.equal(r.condition_logic.chosen_for_price, 'U');
  assert.deepEqual([r.currency, r.ttl_hours], ['CHF', 24]);
  assert.equal(r.catalog.applies_as_unknown, true);
  assert.deepEqual(r.finances_price, { error: 'no price' });
  assert.deepEqual(r.live, {
    N: { avg_price: '10.00', qty_avg_price: '9.50', guide_used: 'sold', guide_fallback: false },
    U: { error: 'maintenance' },
  });
  /** @type {any} */
  const quiet = priceContext({
    management: {
      sampleSet: async () => /** @type {any} */ (null),
      sampleAcquisitions: async () => [{ condition: 'N' }],
      samplePriceCache: async () => /** @type {any[]} */ ([]),
      samplePriceHistory: async () => /** @type {any[]} */ ([]),
    },
    bricklink: { catalogEntry: async () => /** @type {any} */ (null) },
    finances: {
      fetchPrice: async () => ({ price: 5 }),
      priceServiceAccess: async () => ({ service: 'brickowl', access: true }),
    },
  });
  quiet.settings.foreignUserValue = async () => /** @type {any} */ (null);
  const q = await priceProbe(quiet, 1, '1-1', false);
  assert.deepEqual(
    [q.set, q.catalog, q.finances_price, q.live, q.degraded],
    [null, null, { price: 5 }, undefined, undefined],
  );
  assert.equal(q.price_service, 'brickowl');
  assert.equal(q.condition_logic.chosen_for_price, 'N');
});

/** A context for imageDiagnostics from the rows the management repository would deliver. */
function imageContext(/** @type {Record<string, () => Promise<unknown>>} */ rows) {
  return {
    management: {
      accountImageRows: async () => /** @type {any} */ ({ account_count: 1, image_local: null, image_url: null }),
      catalogImage: async () => /** @type {any} */ (null),
      setImageMiss: async () => /** @type {any} */ (null),
      thumbnailImageMiss: async () => /** @type {any} */ (null),
      ...rows,
    },
  };
}

test('an empty tile: unreadable parts, missing files, a tiny preview and both markers', async () => {
  fs.mkdirSync(SET_IMAGES_DIR, { recursive: true });
  fs.writeFileSync(path.join(SET_IMAGES_DIR, '70-1.jpg'), JPEG);
  fs.writeFileSync(path.join(SET_IMAGES_DIR, '70-1_thumb.jpg'), JPEG);
  const cdn = 'https://cdn.rebrickable.com/media/sets/70-1.jpg';
  const cache = /** @type {string} */ (proxyCachePathFor(cdn));
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  fs.writeFileSync(cache, JPEG);
  const r = await imageDiagnostics(
    imageContext({
      accountImageRows: async () => {
        throw new Error('db down');
      },
      catalogImage: async () => ({ image_url: cdn }),
      setImageMiss: async () => ({ checked_at: Date.UTC(2026, 11, 1), reason: null }),
      thumbnailImageMiss: async () => ({ at: 1 }),
    }),
    '70-1',
  );
  assert.deepEqual(
    r.findings.map((/** @type {{ code: string }} */ f) => f.code),
    ['unreadable', 'no_account_holds_set', 'preview_too_small', 'marked_missing', 'preview_marked_failed'],
  );
  assert.equal(r.findings[3].values.reason, 'not_recorded');
  assert.deepEqual([r.database.catalog_image, r.proxy.address, r.proxy.cached], [cdn, cdn, true]);
  assert.deepEqual(r.marker, { since: Date.UTC(2026, 11, 1), reason: null });
  assert.equal(r.local.preview.bytes, JPEG.length);
});

test('a tile whose files are gone, and one where everything is present', async () => {
  const gone = await imageDiagnostics(
    imageContext({
      accountImageRows: async () => ({ account_count: 2, image_local: '/images/sets/71-1.jpg', image_url: null }),
    }),
    '71-1',
  );
  assert.deepEqual(
    gone.findings.map((/** @type {{ code: string }} */ f) => f.code),
    ['local_file_missing_proxy_serves'],
  );
  assert.deepEqual([gone.proxy, gone.marker], [{ address: null, cached: false }, null]);
  fs.writeFileSync(path.join(SET_IMAGES_DIR, '72-1.jpg'), JPEG);
  const orphan = await imageDiagnostics(imageContext({}), '72-1');
  assert.deepEqual(
    orphan.findings.map((/** @type {{ code: string }} */ f) => f.code),
    ['no_file_no_cdn_address', 'preview_missing'],
  );
  fs.writeFileSync(path.join(SET_IMAGES_DIR, '73-1.jpg'), JPEG);
  fs.writeFileSync(path.join(SET_IMAGES_DIR, '73-1_thumb.jpg'), Buffer.alloc(500));
  const fine = await imageDiagnostics(
    imageContext({
      accountImageRows: async () => ({
        account_count: 1,
        image_local: '/x',
        image_url: 'https://cdn.rebrickable.com/z.jpg',
      }),
      setImageMiss: async () => ({ checked_at: '2026-12-01T00:00:00Z', reason: 'http_404' }),
    }),
    '73-1',
  );
  assert.deepEqual(fine.findings, [
    { code: 'marked_missing', values: { since: '2026-12-01T00:00:00.000Z', reason: 'http_404' } },
  ]);
  assert.deepEqual([fine.proxy.cached, fine.marker.reason], [false, 'http_404']);
  const all = await imageDiagnostics(
    imageContext({ accountImageRows: async () => ({ account_count: 1, image_local: '/x', image_url: null }) }),
    '73-1',
  );
  assert.deepEqual(all.findings, [{ code: 'all_present' }]);
});
