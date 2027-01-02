/**
 * The clients the background runs and the voucher check use, against the local HTTPS stub:
 * the LEGO balance fetch, Rebrickable's catalog CSV download, the paged Rebrickable job rows,
 * the ECB rate readers and the error normalisation.
 *
 * Counter-checks (19.12.2026, each alone, then reverted):
 *   A  legoFetch() sends every request as GET → red “the balance fetch posts …”
 *   B  blColorNumber() reads only `ext_ids` → red “colors carry the BrickLink number …” (null)
 *   C  (02.01.2027) firstZipFile() without maxOutputLength → red “an archive that unpacks to more …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const _req = require('../helpers/sources').buildAndRequire();
const { httpsStub, reply, clientsAccess } = require('../helpers/https-stub');
const { legoFetch } = _req('clients/legoBalance.js');
const { loadCatalogCsv } = _req('clients/rebrickableCsv.js');
const { createRebrickableJobs } = _req('clients/rebrickableJobs.js');
const { readDailyRates, readHistory, firstZipFile, ecbFetch } = _req('clients/ecb.js');
const { asFetchError } = _req('clients/fetchError.js');
const { checkResponse, parseThrottleWait, firstBlNumber, RbSet } = _req('clients/responses.js');

const collect = async (/** @type {AsyncIterable<any>} */ it) => {
  const out = [];
  for await (const x of it) out.push(x);
  return out;
};

test('the balance fetch posts to lego.com and hands back body, status and cookies', async t => {
  const stub = await httpsStub(t, (c, res) =>
    reply(res, c.method === 'POST' ? 200 : 403, '{"balance":12.5}', { 'set-cookie': 'a=1; Path=/' }),
  );
  const r = await legoFetch('https://www.lego.com/api/balance', {
    method: 'POST',
    body: '{"card":"1"}',
    headers: { 'content-type': 'application/json' },
  });
  assert.deepEqual(
    [r.ok, r.status, await r.json(), r.headers.getSetCookie?.()],
    [true, 200, { balance: 12.5 }, ['a=1; Path=/']],
  );
  assert.deepEqual([stub.calls[0]?.method, stub.calls[0]?.body], ['POST', '{"card":"1"}']);
  const get = await legoFetch('https://www.lego.com/de-ch/page');
  assert.deepEqual([get.ok, get.status, await get.text()], [false, 403, '{"balance":12.5}']);
  await assert.rejects(legoFetch('https://evil.example/api'));
  assert.equal(stub.calls.length, 2);
});

test('a catalog CSV is unpacked into the target with progress; errors name the file', async t => {
  const packed = zlib.gzipSync('part_num,name\n3001,Brick 2 x 4\n');
  const stub = await httpsStub(t, (c, res) =>
    c.path.endsWith('/parts.csv.gz')
      ? reply(res, 200, packed, { 'content-length': String(packed.length) })
      : reply(res, 404, 'gone'),
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const target = path.join(dir, 'parts.csv');
  /** @type {number[][]} */
  const progress = [];
  await loadCatalogCsv('parts.csv.gz', target, {
    atProgress: (/** @type {number} */ n, /** @type {number} */ total) => progress.push([n, total]),
  });
  assert.equal(fs.readFileSync(target, 'utf8'), 'part_num,name\n3001,Brick 2 x 4\n');
  assert.deepEqual(progress.at(-1), [packed.length, packed.length]);
  assert.equal(stub.calls[0]?.host, 'cdn.rebrickable.com');
  await assert.rejects(loadCatalogCsv('colors.csv.gz', target), { reason: 'network', message: /HTTP 404 for colors/ });
  await assert.rejects(loadCatalogCsv('../secret.csv.gz', target), { reason: 'address' });
  assert.equal(stub.calls.length, 2);
});

test('job rows page through Rebrickable; a foreign next ends the list', async t => {
  const stub = await httpsStub(t, (c, res) => {
    if (c.path.includes('/minifigs/') && !c.path.includes('page=2'))
      return reply(res, 200, {
        next: 'https://rebrickable.com/api/v3/lego/sets/1-1/minifigs/?page=2',
        results: [{ set_num: 'fig-1', set_name: 'Pilot', quantity: 2, set_img_url: 'https://cdn/x.png' }],
      });
    if (c.path.includes('page=2'))
      return reply(res, 200, {
        next: 'https://evil.example/steal',
        results: [{ set_num: 'fig-2', set_name: '', quantity: null }],
      });
    reply(res, 500, '');
  });
  const jobs = createRebrickableJobs(clientsAccess(), async () => 'rb-key');
  assert.deepEqual(await jobs.setMinifigs('1-1'), [
    { figNumber: 'fig-1', figName: 'Pilot', quantity: 2, imageUrl: 'https://cdn/x.png' },
    { figNumber: 'fig-2', figName: null, quantity: 1, imageUrl: null },
  ]);
  assert.equal(stub.calls.length, 2);
  assert.equal(stub.calls[0]?.headers.authorization, 'key rb-key');
  // Without a key nothing is asked; with the quota used up neither.
  assert.deepEqual(
    await createRebrickableJobs(clientsAccess(), async () => /** @type {any} */ (null)).setMinifigs('1-1'),
    [],
  );
  assert.deepEqual(
    await createRebrickableJobs(clientsAccess({ allowed: false }), async () => 'k').setMinifigs('1-1'),
    [],
  );
  assert.equal(stub.calls.length, 2);
});

test('a refused batch of part numbers is skipped, the next one still asked', async t => {
  let n = 0;
  const stub = await httpsStub(t, (_c, res) =>
    n++ === 0
      ? reply(res, 404, '{"detail":"Not found"}')
      : reply(res, 200, { results: [{ part_num: '3001', external_ids: { BrickLink: ['3001b'] } }] }),
  );
  const jobs = createRebrickableJobs(clientsAccess(), async () => 'k');
  const numbers = Array.from({ length: 501 }, (_, i) => `p${i}`);
  const batches = await collect(jobs.partsByNumbers(numbers));
  assert.deepEqual(batches, [{ asked: ['p500'], parts: [{ partNumber: '3001', blNumber: '3001b' }] }]);
  assert.equal(stub.calls.length, 2);
  assert.deepEqual(await collect(createRebrickableJobs(clientsAccess(), async () => '').partsByNumbers(['1'])), []);
});

test('colors carry the BrickLink number in both of Rebrickable’s shapes; a 429 waits and retries', async t => {
  let n = 0;
  const stub = await httpsStub(t, (_c, res) =>
    n++ === 0
      ? reply(res, 429, '{"detail":"Request was throttled. Expected available in 0 seconds."}')
      : reply(res, 200, {
          results: [
            { id: 1, name: 'Blue', rgb: '0055BF', external_ids: { BrickLink: { ext_ids: [7] } } },
            { id: 2, name: null, rgb: '', external_ids: { BrickLink: [11] } },
            { id: 3, name: 'Odd', rgb: 'FFFFFF', external_ids: { BrickLink: ['x'] } },
          ],
        }),
  );
  const access = clientsAccess();
  const colors = await collect(createRebrickableJobs(access, async () => 'k').colors());
  assert.deepEqual(colors, [
    { id: 1, name: 'Blue', hex: '0055BF', blColorId: 7 },
    { id: 2, name: '', hex: null, blColorId: 11 },
    { id: 3, name: 'Odd', hex: 'FFFFFF', blColorId: null },
  ]);
  assert.deepEqual(access.seen.throttled, [500]);
  assert.equal(stub.calls.length, 2);
});

test('a malformed job response loses only that request', async t => {
  await httpsStub(t, (_c, res) => reply(res, 200, { results: [{ part: 'not an object' }] }));
  const rows = await collect(createRebrickableJobs(clientsAccess(), async () => 'k').setParts('1-1'));
  assert.deepEqual(rows, []);
});

test('the ECB readers keep valid rates only; the history skips EUR, gaps and foreign rows', () => {
  const xml = `<Cube time="2026-12-18"><Cube currency="USD" rate="1.05"/><Cube currency="JPY" rate="0"/>
    <Cube currency="CHF" rate="0.94"/></Cube>`;
  assert.deepEqual(readDailyRates(xml), [
    { day: '2026-12-18', currency: 'USD', per_eur: 1.05 },
    { day: '2026-12-18', currency: 'CHF', per_eur: 0.94 },
  ]);
  const csv = 'Date,USD,EUR,CHF,x\r\n2026-12-18,1.05,1,N/A,3\nnot a date,1,1,1,1\n2026-12-17,,1,0.95,\n\n';
  assert.deepEqual(readHistory(csv), [
    { day: '2026-12-18', currency: 'USD', per_eur: 1.05 },
    { day: '2026-12-17', currency: 'CHF', per_eur: 0.95 },
  ]);
  assert.deepEqual(readHistory(''), []);
});

/** A one-file ZIP as the ECB sends it, with `method` 0 (stored) or 8 (deflate). */
function zip(/** @type {Buffer} */ content, method = 8) {
  const data = method === 8 ? zlib.deflateRawSync(content) : content;
  const name = Buffer.from('h.csv');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(method, 8);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(method, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42);
  const dirAt = local.length + name.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt32LE(dirAt, 16);
  return Buffer.concat([local, name, data, central, name, end]);
}

test('the ZIP reader unpacks stored and deflated files and names a broken archive', async () => {
  const csv = Buffer.from('Date,USD\n2026-12-18,1.05\n');
  assert.equal((await firstZipFile(zip(csv, 8))).toString(), csv.toString());
  assert.equal((await firstZipFile(zip(csv, 0))).toString(), csv.toString());
  await assert.rejects(firstZipFile(zip(csv, 12)), /compression 12 unknown/);
  await assert.rejects(firstZipFile(Buffer.from('plain text, no archive')), /not a ZIP archive/);
  const noDirectory = zip(csv);
  noDirectory.writeUInt32LE(0, noDirectory.length - 22 - 46 - 5);
  await assert.rejects(firstZipFile(noDirectory), /zentrales Verzeichnis/);
  const noLocal = zip(csv);
  noLocal.writeUInt32LE(0, 0);
  await assert.rejects(firstZipFile(noLocal), /lokaler Kopf/);
});

test('an archive that unpacks to more than any history is refused', async () => {
  const bomb = zip(Buffer.alloc(65 * 1024 * 1024));
  assert.ok(bomb.length < 100_000, `${bomb.length} bytes`);
  await assert.rejects(firstZipFile(bomb), { code: 'ERR_BUFFER_TOO_LARGE' });
});

test('the ECB fetch accepts only HTTPS to the ECB and only a 200', async t => {
  const stub = await httpsStub(t, (c, res) =>
    c.path.endsWith('daily.xml') ? reply(res, 200, '<Cube/>') : reply(res, 503, ''),
  );
  assert.equal((await ecbFetch('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml')).toString(), '<Cube/>');
  await assert.rejects(ecbFetch('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip'), /ECB 503/);
  await assert.rejects(ecbFetch('http://www.ecb.europa.eu/x'), /rates only from/);
  await assert.rejects(ecbFetch('https://rates.example/x'), /rates only from/);
  assert.equal(stub.calls.length, 2);
});

test('a thrown object keeps its message and flags; anything else becomes a plain error', () => {
  const e = new Error('as is');
  assert.equal(asFetchError(e), e);
  const f = asFetchError({ message: 'quota', isQuota: true, isTransient: true, isCloudflare: true, detail: { a: 1 } });
  assert.deepEqual(
    [f.message, f.isQuota, f.isTransient, f.isCloudflare, f.detail],
    ['quota', true, true, true, { a: 1 }],
  );
  assert.equal(asFetchError('text').message, 'text');
  const g = asFetchError(null);
  assert.deepEqual([g.message, g.isQuota, g.detail], ['unknown fetch error', undefined, undefined]);
});

test('response helpers: the first finding names the path, waits and BrickLink numbers have fallbacks', () => {
  assert.throws(
    () => checkResponse('Rebrickable', RbSet, { name: 'x' }),
    /Rebrickable: unexpected response \(set_num:/,
  );
  assert.throws(() => checkResponse('Rebrickable', RbSet, null), /\(\$:/);
  assert.equal(parseThrottleWait('{"detail":"Expected available in 3 seconds."}'), 3500);
  assert.equal(parseThrottleWait('not json'), 5000);
  assert.equal(parseThrottleWait('{"detail":"later"}'), 5000);
  assert.deepEqual(
    [firstBlNumber({ BrickLink: [12] }), firstBlNumber({ BrickLink: [] }), firstBlNumber(null)],
    ['12', null, null],
  );
});
