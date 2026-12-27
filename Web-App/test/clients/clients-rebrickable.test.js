/**
 * The Rebrickable client (clients/rebrickable.ts) against a local HTTPS stub with fixtures:
 * set, theme, paged part lists, minifigs, colors, part images, the BrickLink mapping, the
 * instruction scrape and downloads — and the error paths: 429 with wait time, 403, 404, 5xx,
 * broken JSON, a foreign `next`, a dropped connection and a timeout.
 *
 * Counter-checks (measured 22.11.2026, each alone):
 *   A  in httpsGetRobust() the 429 branch removed → red: “429: waits as told, throttles …”
 *   B  in fetchSetParts() `hostAllowed(…)` replaced by `true` → red: “a foreign `next` …”
 *   C  in rbGet() `if (status === 404) return null` removed → red: “unknown set: null …”
 *   D  in blPartToRb() the cross-check of path 1 removed → red: “BrickLink → Rebrickable …”
 *   E  in rbGet() the 429 line removed (plain Error again) → red: “429: waits as told …”
 *   F  in jobGet() the 429 branch ends the run instead of waiting → red: “background runs: a 429 is waited out …”
 *   G  in partsByNumbers() `if (answer.stop) return` removed → red: “… a lasting server error ends the run”
 *      (the second batch is asked)
 *   I  fetchOnce() back to a browser's User-Agent → red: “set and theme …” and “the instruction scrape …”
 *   J  asOperatorSays() returning `o` unchanged (src/externalSources/sources.ts) → red: “an image request …”
 *   H  in blColorNumber() only the bare list read → red: “background runs: a 429 …” (Black without 11)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mock } = require('node:test');

const _req = require('../helpers/sources').buildAndRequire();
const { httpsStub, reply, fixture, clientsAccess } = require('../helpers/https-stub');
const rb = {
  ..._req('clients/rebrickable.js'),
  ..._req('clients/rebrickableErrors.js'),
  ..._req('clients/responses.js'),
};
const { RbSet } = _req('clients/responses.js');

const API = '/api/v3/lego';
/** Rebrickable's API and pages see who asks, not a browser. */
const OWN_NAME = `BrickInventory/${require('../../package.json').version}`;
/** Answers by path (without query); unknown paths 404. */
/** @typedef {import('../helpers/https-stub').Call} Call @typedef {import('node:http').ServerResponse} Res */
const byPath =
  (/** @type {Record<string, unknown[] | ((c: Call, res: Res) => void)>} */ routes) =>
  (/** @type {Call} */ c, /** @type {Res} */ res) => {
    const p = c.path.split('?')[0];
    const a = routes[p];
    if (typeof a === 'function') return a(c, res);
    if (a) return reply(res, .../** @type {[number, any, Record<string, string>?]} */ (a));
    reply(res, 404, { detail: 'Not found.' });
  };

test('set and theme; the theme is remembered per client', async t => {
  const stub = await httpsStub(
    t,
    byPath({
      [`${API}/sets/10294-1/`]: [200, fixture('rebrickable-set.json')],
      [`${API}/themes/721/`]: [200, fixture('rebrickable-theme.json')],
    }),
  );
  const k = rb.createRebrickable(clientsAccess());
  const set = await k.fetchSet('10294-1');
  assert.deepEqual([set.name, set.num_parts], ['Titanic', 9090]);
  assert.equal(await k.getThemeName(set.theme_id), 'Icons');
  assert.equal(await k.getThemeName(721), 'Icons');
  assert.equal(await k.getThemeName(0), null);
  assert.equal(stub.calls.filter(c => c.path.startsWith(`${API}/themes/`)).length, 1);
  assert.equal(stub.calls[0].headers.authorization, 'key rb-key');
  assert.match(stub.calls[0].path, /page_size=500/);
  assert.equal(stub.calls[0].headers['user-agent'], OWN_NAME);
});

test('an image request names what the operator says, otherwise what the image servers accept', async t => {
  const stub = await httpsStub(t, (_c, res) => reply(res, 200, 'x'));
  const { buildSources } = _req('src/externalSources/sources.js');
  const url = 'https://cdn.rebrickable.com/media/sets/10294-1.jpg';
  await buildSources(clientsAccess()).fetchImage(url, { maxBytes: 100 });
  await buildSources(clientsAccess(), undefined, () => 'Own/1').fetchImage(url, { maxBytes: 100 });
  const [standard, own] = stub.calls.map(c => c.headers);
  assert.match(String(standard?.['user-agent']), /^Mozilla/);
  assert.equal(own?.['user-agent'], 'Own/1');
  assert.equal(own?.referer, standard?.referer, 'the other headers stay');
});

test('unknown set: null; another status is an error with the start of the body', async t => {
  await httpsStub(t, byPath({ [`${API}/sets/1-1/`]: [500, 'Internal Server Error'] }));
  const k = rb.createRebrickable(clientsAccess());
  assert.equal(await k.fetchSet('404-1'), null);
  await assert.rejects(k.fetchSet('1-1'), /Rebrickable 500: Internal Server Error/);
});

test('without key or quota a set lookup is locked; the access check uses the same path', async t => {
  const stub = await httpsStub(t, byPath({ [`${API}/themes/`]: [200, { count: 1, next: null, results: [] }] }));
  await assert.rejects(
    rb.createRebrickable(clientsAccess({ keys: { rebrickable_api_key: '' } })).fetchSet('10294-1'),
    (/** @type {any} */ err) => err instanceof rb.RebrickableLocked && err.reason === 'no_key',
  );
  await assert.rejects(
    rb.createRebrickable(clientsAccess({ allowed: false })).fetchSet('10294-1'),
    (/** @type {any} */ err) =>
      err instanceof rb.RebrickableLocked && err.reason === 'quota' && /100\/day/.test(err.message),
  );
  assert.equal(stub.calls.length, 0);
  await rb.createRebrickable(clientsAccess()).checkRebrickableAccess();
  assert.match(stub.calls[0].path, /^\/api\/v3\/lego\/themes\/\?page_size=1$/);
});

test('rebrickableJson: every failure is null', async t => {
  await httpsStub(
    t,
    byPath({
      [`${API}/sets/10294-1/`]: [200, fixture('rebrickable-set.json')],
      [`${API}/sets/kaputt-1/`]: [200, '{"set_num": '],
      [`${API}/sets/falsch-1/`]: [200, { name: 'ohne Nummer' }],
    }),
  );
  const k = rb.createRebrickable(clientsAccess());
  assert.equal((await k.rebrickableJson('/lego/sets/10294-1/', RbSet)).name, 'Titanic');
  assert.equal(await k.rebrickableJson('/lego/sets/kaputt-1/', RbSet), null);
  assert.equal(await k.rebrickableJson('/lego/sets/falsch-1/', RbSet), null);
  assert.equal(await k.rebrickableJson('/lego/sets/fehlt-1/', RbSet), null);
  assert.equal(
    await rb.createRebrickable(clientsAccess({ keys: { rebrickable_api_key: '' } })).rebrickableJson('/x/', RbSet),
    null,
  );
  assert.equal(await rb.createRebrickable(clientsAccess({ allowed: false })).rebrickableJson('/x/', RbSet), null);
});

test('429: waits as told, throttles the foreground and tries again', async t => {
  let n = 0;
  await httpsStub(
    t,
    byPath({
      [`${API}/sets/10294-1/`]: (/** @type {Call} */ _c, /** @type {Res} */ res) =>
        n++ < 1
          ? reply(res, 429, { detail: 'Request was throttled. Expected available in 0 seconds.' })
          : reply(res, 200, fixture('rebrickable-set.json')),
      [`${API}/sets/immer-1/`]: [429, 'kein json'],
    }),
  );
  const row = clientsAccess();
  const k = rb.createRebrickable(row);
  assert.equal((await k.fetchSet('10294-1')).name, 'Titanic');
  assert.deepEqual(row.seen.throttled, [500]);
  // Three times 429 (fallback wait 5 s, set clock instead of waiting): the status stays.
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const run = k.httpsGetRobust('https://rebrickable.com/api/v3/lego/sets/immer-1/', { Authorization: 'key x' });
  while (row.seen.throttled.length < 4) {
    await new Promise(r => setImmediate(r));
    mock.timers.tick(5000);
  }
  assert.deepEqual(await run, { status: 429, body: '', buffer: Buffer.alloc(0) });
  assert.deepEqual(row.seen.throttled.slice(1), [5000, 5000, 5000]);
  // A set lookup turns the lasting 429 into its own error: the caller says "wait", not "no connection".
  const lookup = assert.rejects(k.fetchSet('immer-1'), rb.RebrickableThrottled);
  while (row.seen.throttled.length < 7) {
    await new Promise(r => setImmediate(r));
    mock.timers.tick(5000);
  }
  await lookup;
  assert.equal(rb.parseThrottleWait('{"detail": "Expected available in 3 seconds."}'), 3500);
});

test('the part list page by page; 403 means refused', async t => {
  await httpsStub(
    t,
    byPath({
      [`${API}/sets/10294-1/parts/`]: (/** @type {Call} */ c, /** @type {Res} */ res) =>
        reply(res, 200, fixture(c.path.includes('page=2') ? 'rebrickable-parts-2.json' : 'rebrickable-parts-1.json')),
      [`${API}/sets/geheim-1/parts/`]: [403, 'Forbidden'],
      [`${API}/sets/kaputt-1/parts/`]: [200, 'kein json'],
      [`${API}/sets/fehler-1/parts/`]: [502, 'Bad Gateway'],
    }),
  );
  const k = rb.createRebrickable(clientsAccess());
  const { parts, refused } = await k.fetchSetParts('10294-1');
  assert.deepEqual(
    parts.map(
      (/** @type {{ part: { part_num: string }, color: { id: number }, quantity: number, is_spare: boolean }} */ p) => [
        p.part.part_num,
        p.color.id,
        p.quantity,
        p.is_spare,
      ],
    ),
    [
      ['3001', 0, 4, false],
      ['3002', 0, 2, false],
      ['3003', 15, 1, true],
    ],
  );
  assert.equal(refused, false);
  assert.deepEqual(await k.fetchSetParts('geheim-1'), { parts: [], refused: true });
  assert.deepEqual(await k.fetchSetParts('kaputt-1'), { parts: [], refused: false });
  assert.deepEqual(await k.fetchSetParts('fehler-1'), { parts: [], refused: false });
  assert.deepEqual(await k.fetchSetParts('fehlt-1'), { parts: [], refused: false });
  assert.deepEqual(await rb.createRebrickable(clientsAccess({ allowed: false })).fetchSetParts('10294-1'), {
    parts: [],
    refused: false,
  });
  await assert.rejects(
    rb.createRebrickable(clientsAccess({ keys: { rebrickable_api_key: '' } })).fetchSetParts('10294-1'),
    /not configured/,
  );
});

test('a foreign `next` does not get the key', async t => {
  const page = JSON.parse(fixture('rebrickable-parts-1.json'));
  page.next = 'https://example.org/stiehlt-den-schluessel/?page=2';
  const stub = await httpsStub(t, byPath({ [`${API}/sets/10294-1/parts/`]: [200, page] }));
  // fetch.ts would refuse the host as well; the client must not even try, and says why.
  /** @type {string[]} */
  const reported = [];
  t.mock.method(console, 'error', (/** @type {unknown[]} */ ...a) => reported.push(a.join(' ')));
  const { parts } = await rb.createRebrickable(clientsAccess()).fetchSetParts('10294-1');
  assert.equal(parts.length, 2);
  assert.ok(
    reported.some(line => /next points to a foreign host, 10294-1 stays incomplete/.test(line)),
    reported.join('\n'),
  );
  assert.deepEqual(
    stub.calls.map(c => c.host),
    ['rebrickable.com'],
  );
});

test('minifigs of a set, a minifig, its parts', async t => {
  await httpsStub(
    t,
    byPath({
      [`${API}/sets/10294-1/minifigs/`]: [200, fixture('rebrickable-minifigs.json')],
      [`${API}/sets/kaputt-1/minifigs/`]: [200, '{'],
      [`${API}/minifigs/fig-000001/`]: [200, fixture('rebrickable-minifig.json')],
      [`${API}/minifigs/fig-000001/parts/`]: [200, fixture('rebrickable-parts-2.json')],
    }),
  );
  const k = rb.createRebrickable(clientsAccess());
  assert.deepEqual(await k.getSetMinifigs('10294'), [
    {
      fig_number: 'fig-000001',
      fig_name: 'Kapitän',
      quantity: 2,
      image_url: 'https://cdn.rebrickable.com/media/sets/fig-000001.jpg',
    },
  ]);
  assert.deepEqual(await k.getSetMinifigs('kaputt-1'), []);
  assert.deepEqual(await k.getSetMinifigs('fehlt-1'), []);
  assert.deepEqual(await k.getMinifigInfo('fig-000001'), {
    fig_number: 'fig-000001',
    fig_name: 'Kapitän',
    image_url: 'https://cdn.rebrickable.com/media/sets/fig-000001.jpg',
  });
  assert.equal(await k.getMinifigInfo('fig-999999'), null);
  assert.deepEqual(await k.fetchMinifigParts('fig-000001'), [
    { part_num: '3003', color_id: 15, quantity: 1, bl_part_num: '3003' },
  ]);
  assert.equal(await k.fetchMinifigParts('fig-999999'), null);
  const without = rb.createRebrickable(clientsAccess({ keys: { rebrickable_api_key: '' } }));
  assert.deepEqual([await without.getSetMinifigs('10294-1'), await without.fetchMinifigParts('fig-1')], [[], null]);
  assert.equal(await rb.createRebrickable(clientsAccess({ allowed: false })).fetchMinifigParts('fig-1'), null);
});

test('colors once per client; a part with its image in the chosen color', async t => {
  const stub = await httpsStub(
    t,
    byPath({
      [`${API}/colors/`]: [200, fixture('rebrickable-colors.json')],
      [`${API}/parts/`]: (/** @type {Call} */ c, /** @type {Res} */ res) =>
        c.path.includes('part_nums=3001')
          ? reply(res, 200, fixture('rebrickable-part-search.json'))
          : reply(res, 200, { count: 0, next: null, results: [] }),
      [`${API}/parts/3001/colors/15/`]: [200, fixture('rebrickable-part-color.json')],
      [`${API}/parts/3001/colors/4/`]: [200, '{'],
    }),
  );
  const k = rb.createRebrickable(clientsAccess());
  const colors = await k.getBrickColors();
  assert.deepEqual(colors[1], { id: 15, name: 'White', hex: 'FFFFFF' });
  assert.equal(await k.getBrickColors(), colors);
  assert.equal(stub.calls.filter(c => c.path.startsWith(`${API}/colors/`)).length, 1);
  assert.deepEqual(await k.lookupPart('3001', 15), {
    part_name: 'Brick 2 x 4',
    category_name: '11',
    image_url: 'https://cdn.rebrickable.com/media/parts/3001-15.png',
  });
  // Broken color answer: the part image stays.
  assert.equal((await k.lookupPart('3001', 4)).image_url, 'https://cdn.rebrickable.com/media/parts/3001.png');
  assert.equal((await k.lookupPart('3001', null)).image_url, 'https://cdn.rebrickable.com/media/parts/3001.png');
  assert.equal(await k.lookupPart('9999', 15), null);
  const without = rb.createRebrickable(clientsAccess({ keys: { rebrickable_api_key: '' } }));
  assert.deepEqual([await without.getBrickColors(), await without.lookupPart('3001')], [[], null]);
});

test('BrickLink → Rebrickable: only a proven number', async t => {
  await httpsStub(
    t,
    byPath({
      [`${API}/parts/973/`]: [200, fixture('rebrickable-part-973.json')],
      [`${API}/parts/970/`]: [200, { part_num: '970', external_ids: { BrickLink: ['anders'] } }],
      [`${API}/parts/`]: (/** @type {Call} */ c, /** @type {Res} */ res) =>
        c.path.includes('bricklink_id=970')
          ? reply(res, 200, fixture('rebrickable-part-filter.json'))
          : c.path.includes('bricklink_id=leer')
            ? reply(res, 404, { detail: 'Not found.' })
            : reply(res, 200, { count: 50000, next: null, results: [] }),
    }),
  );
  const k = rb.createRebrickable(clientsAccess());
  assert.equal(await k.blPartToRb('973'), '973c00');
  assert.equal(await k.blPartToRb('970'), '970c00');
  assert.equal(await k.blPartToRb('leer'), null);
  assert.equal(k.blFilterIneffective(), false);
  // More than a thousand hits: the filter was ignored, and the client stops asking it.
  assert.equal(await k.blPartToRb('3001'), null);
  assert.equal(k.blFilterIneffective(), true);
  assert.equal(await k.blPartToRb('970'), null);
  assert.equal(rb.firstBlNumber({ BrickLink: ['973', '973a'] }), '973');
  assert.equal(rb.firstBlNumber(null), null);
});

test('the instruction scrape takes only PDF links of LEGO and Rebrickable, each once', async t => {
  const stub = await httpsStub(
    t,
    byPath({
      '/sets/10294-1/': [200, fixture('rebrickable-set-page.html'), { 'content-type': 'text/html' }],
    }),
  );
  const k = rb.createRebrickable(clientsAccess());
  assert.deepEqual(await k.scrapeInstructions('10294'), [
    {
      url: 'https://www.lego.com/cdn/product-assets/product.bi.core.pdf/6420974.pdf',
      description: 'Anleitung 10294-1',
    },
    { url: 'https://cdn.rebrickable.com/media/instructions/10294-1-b2.pdf', description: 'Anleitung 10294-1' },
  ]);
  assert.deepEqual(await k.scrapeInstructions('fehlt-1'), []);
  assert.equal(stub.calls[0].headers.authorization, undefined, 'the web page gets no key');
  assert.equal(stub.calls[0].headers['user-agent'], OWN_NAME);
});

test('a dropped connection is retried, the third drop is thrown', async t => {
  let n = 0;
  const stub = await httpsStub(t, (_c, res) => (n++ < 1 ? res.socket?.destroy() : reply(res, 200, '{"ok":1}')));
  const k = rb.createRebrickable(clientsAccess());
  const r = await k.httpsGetRobust('https://rebrickable.com/api/v3/x/', {}, 5000);
  assert.deepEqual([r.status, r.body], [200, '{"ok":1}']);
  assert.equal(stub.calls.length, 2);
  n = -10;
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const run = k.httpsGetRobust('https://rebrickable.com/api/v3/x/', {}, 5000);
  const expected = assert.rejects(run, (/** @type {any} */ err) => err.isTransient === true);
  while (stub.calls.length < 5) {
    await new Promise(r => setImmediate(r));
    mock.timers.tick(1500);
  }
  await expected;
});

test('a hanging Rebrickable ends at the deadline: null for rebrickableJson', async t => {
  const stub = await httpsStub(t, () => {});
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const run = rb.createRebrickable(clientsAccess()).rebrickableJson('/lego/sets/10294-1/', RbSet);
  let done = false;
  void run.then(() => {
    done = true;
  });
  // Three attempts of 8 s, between them 1.5 s; the clock only moves once a request is out.
  await stub.nextCall();
  while (!done) {
    mock.timers.tick(8000);
    await new Promise(r => setImmediate(r));
    mock.timers.tick(1500);
    await new Promise(r => setImmediate(r));
  }
  assert.equal(await run, null);
  assert.ok(stub.calls.length >= 1 && stub.calls.length <= 3, `${stub.calls.length} requests`);
});

test('background runs: a 429 is waited out, colors page by page with their BrickLink number', async t => {
  let throttledOnce = false;
  const stub = await httpsStub(
    t,
    byPath({
      [`${API}/colors/`]: (/** @type {Call} */ c, /** @type {Res} */ res) => {
        if (!throttledOnce) {
          throttledOnce = true;
          return reply(res, 429, { detail: 'Request was throttled. Expected available in 0 seconds.' });
        }
        if (c.path.includes('page=2'))
          return reply(res, 200, {
            results: [{ id: 15, name: 'White', rgb: 'FFFFFF', external_ids: { BrickLink: [1] } }],
            next: 'https://example.org/colors/?page=3',
          });
        reply(res, 200, {
          results: [
            { id: 0, name: 'Black', rgb: '05131D', external_ids: { BrickLink: { ext_ids: [11] } } },
            { id: 9999, name: 'Unknown', rgb: null },
          ],
          next: 'https://rebrickable.com/api/v3/lego/colors/?page=2',
        });
      },
    }),
  );
  const row = clientsAccess();
  const k = rb.createRebrickable(row);
  const colors = [];
  for await (const c of k.colors()) colors.push(c);
  assert.deepEqual(colors, [
    { id: 0, name: 'Black', hex: '05131D', blColorId: 11 },
    { id: 9999, name: 'Unknown', hex: null, blColorId: null },
    { id: 15, name: 'White', hex: 'FFFFFF', blColorId: 1 },
  ]);
  assert.deepEqual(row.seen.throttled, [500], 'the 429 pauses every process');
  assert.deepEqual(
    stub.calls.map(c => c.host),
    ['rebrickable.com', 'rebrickable.com', 'rebrickable.com'],
    'a foreign next gets no request',
  );
  assert.equal(row.seen.counted.length, 3, 'every request counts against the daily quota');
});

test('background runs: part numbers in batches; a lasting server error ends the run', async t => {
  const stub = await httpsStub(
    t,
    byPath({
      [`${API}/parts/`]: (/** @type {Call} */ c, /** @type {Res} */ res) =>
        c.path.includes('kaputt')
          ? reply(res, 502, 'Bad Gateway')
          : reply(res, 200, {
              results: [{ part_num: '3001', external_ids: { BrickLink: ['3001x'] } }, { part_num: '3002' }],
            }),
    }),
  );
  const k = rb.createRebrickable(clientsAccess());
  const batches = [];
  for await (const b of k.partsByNumbers(['3001', '3002'])) batches.push(b);
  assert.deepEqual(batches, [
    {
      asked: ['3001', '3002'],
      parts: [
        { partNumber: '3001', blNumber: '3001x' },
        { partNumber: '3002', blNumber: null },
      ],
    },
  ]);
  assert.match(stub.calls[0].path, /part_nums=3001,3002&page_size=500/);

  // 501 numbers are two batches; the first fails twice (10 s apart), the second is never asked.
  const numbers = ['kaputt', ...Array.from({ length: 500 }, (_, i) => `n${i}`)];
  stub.calls.length = 0;
  // Captured before the mock: real time lets the stub answer while the client's clock is moved by hand.
  const realTimeout = setTimeout;
  const realWait = (/** @type {number} */ ms) => new Promise(r => realTimeout(r, ms));
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const run = (async () => {
    const seen = [];
    for await (const b of k.partsByNumbers(numbers)) seen.push(b);
    return seen;
  })();
  while (stub.calls.length < 2) {
    await realWait(20);
    mock.timers.tick(2_000);
  }
  assert.deepEqual(await run, []);
  assert.equal(stub.calls.length, 2, 'once retried, then the run ends');

  const without = rb.createRebrickable(clientsAccess({ keys: { rebrickable_api_key: '' } }));
  for await (const _ of without.partsByNumbers(['3001'])) assert.fail('without a key nothing is asked');
  assert.equal(stub.calls.length, 2);
});

test('downloads: only allowed hosts, only complete files with the right start', async t => {
  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(200, 0x41)]);
  await httpsStub(
    t,
    byPath({
      '/media/instructions/ok.pdf': [200, pdf],
      '/media/instructions/klein.pdf': [200, Buffer.from('%PDF-')],
      '/media/instructions/falsch.pdf': [200, Buffer.alloc(200, 0x42)],
      '/media/instructions/fehlt.pdf': [404, ''],
      '/media/instructions/gross.pdf': [200, Buffer.alloc(5000, 0x41)],
    }),
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-download-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  /** @param {string} n */
  const target = n => path.join(dir, 'unter', n);
  const PDF = Buffer.from('%PDF-');
  /** @param {string} n */
  const cdn = n => `https://cdn.rebrickable.com/media/instructions/${n}`;
  assert.equal(await rb.downloadFile(cdn('ok.pdf'), target('ok.pdf'), undefined, PDF), true);
  assert.deepEqual(fs.readFileSync(target('ok.pdf')), pdf);
  assert.equal(await rb.downloadFile(cdn('ok.pdf'), target('ok.pdf')), true, 'already there');
  for (const [n, max] of /** @type {[string, number | undefined][]} */ ([
    ['klein.pdf', undefined],
    ['falsch.pdf', undefined],
    ['fehlt.pdf', undefined],
    ['gross.pdf', 1000],
  ])) {
    assert.equal(await rb.downloadFile(cdn(n), target(n), max, PDF), false, n);
    assert.equal(fs.existsSync(target(n)), false, `${n} stays behind`);
  }
  assert.equal(await rb.downloadFile('https://example.org/x.pdf', target('fremd.pdf')), false);
});
