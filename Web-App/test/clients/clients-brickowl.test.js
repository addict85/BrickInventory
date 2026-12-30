/**
 * The Brick Owl client (clients/brickowl.ts) against a local HTTPS stub: the key travels only in the header, the
 * number lists and the daily price file are read as the API documents them.
 *
 * Counter-checks (each alone):
 *   A  the columns read by position instead of by header name → red: “the price file is read by its header”
 *   B  the `broken`/`readableEnded` checks removed → red: “a price file that breaks off is an error”
 *   C  the key sent as a query parameter → red: “the key stands in the header only”
 *   D  the status check of the price file removed → red: “a refused price file names the status”
 *   E  the full block not emptied after it was handed on → red: “a large price file comes in blocks”
 *   F  the count() in options() removed → red: “every request counts, a used-up quota asks nothing”
 *
 * No prerequisites.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const _req = require('../helpers/sources').buildAndRequire();
const { httpsStub, reply, clientsAccess } = require('../helpers/https-stub');
const { createBrickowl } = _req('clients/brickowl.js');

const access = () => clientsAccess({ keys: { brickowl_api_key: 'bo-secret' } });
const FIELDS = ['average', 'qty_average', 'min', 'max'];
const COLUMNS = ['6months', 'current'].flatMap(p => ['new', 'used'].flatMap(c => FIELDS.map(f => `${p}_${f}_${c}`)));
/** @param {string[]} order @param {Record<string, string | number>} values */
const line = (order, values) => order.map(n => values[n] ?? '').join(',');
/** @param {AsyncIterable<unknown[]>} rows */
async function all(rows) {
  const out = [];
  for await (const block of rows) out.push(...block);
  return out;
}

test('the key stands in the header only', async t => {
  const stub = await httpsStub(t, (_c, res) => reply(res, 200, { email: 'x' }));
  await createBrickowl(access()).checkBrickowlAccess();
  const [c] = stub.calls;
  assert.equal(c.host, 'api.brickowl.com');
  assert.equal(c.path, '/v1/user/details');
  assert.equal(c.headers.authorization, 'Bearer bo-secret');
});

test('without a key nothing is asked; a refused one names the status', async t => {
  const stub = await httpsStub(t, (_c, res) => reply(res, 403, 'no'));
  await assert.rejects(createBrickowl(clientsAccess()).checkBrickowlAccess(), /not configured/);
  assert.equal(stub.calls.length, 0);
  await assert.rejects(createBrickowl(access()).checkBrickowlAccess(), { status: 403 });
});

test('every request counts, a used-up quota asks nothing', async t => {
  const stub = await httpsStub(t, (_c, res) => reply(res, 200, { boids: [] }));
  const open = access();
  await createBrickowl(open).brickowlIds('Gear', 'set_number');
  await createBrickowl(open).brickowlLookup('Set', 'set_number', '1-1');
  assert.deepEqual(open.seen.counted, ['brickowl', 'brickowl']);
  const usedUp = clientsAccess({ keys: { brickowl_api_key: 'bo-secret' }, allowed: false });
  await assert.rejects(createBrickowl(usedUp).brickowlIds('Gear', 'set_number'), /daily limit reached/);
  await assert.rejects(all(createBrickowl(usedUp).brickowlPrices('set')), /daily limit reached/);
  assert.equal(stub.calls.length, 2);
});

test('number lists, colours and a single look-up', async t => {
  await httpsStub(t, (c, res) => {
    if (c.path.includes('id_list')) return reply(res, 200, { boids: { '100-1': ['3001', '3001a'], 200: ['3002'] } });
    if (c.path.includes('color_list'))
      return reply(res, 200, { 38: { name: 'Red', bl_ids: ['5'] }, 0: { name: 'No' } });
    return reply(res, 200, { boids: ['737117', '737118'] });
  });
  const bo = createBrickowl(access());
  assert.deepEqual(
    (await bo.brickowlIds('Part', 'bl_item_no')).sort((/** @type {any} */ a, /** @type {any} */ b) =>
      a.id < b.id ? -1 : 1,
    ),
    [
      { boid: '100-1', id: '3001' },
      { boid: '100-1', id: '3001a' },
      { boid: '200', id: '3002' },
    ],
  );
  assert.deepEqual(await bo.brickowlColors(), [{ blColor: 5, boColor: 38 }]);
  assert.deepEqual(await bo.brickowlLookup('Set', 'set_number', '40806-1'), ['737117', '737118']);
});

test('an empty number list is no error', async t => {
  await httpsStub(t, (_c, res) => reply(res, 200, { boids: [] }));
  assert.deepEqual(await createBrickowl(access()).brickowlIds('Gear', 'set_number'), []);
});

test('the price file is read by its header', async t => {
  // Another order and an unknown column, as Brick Owl adds them.
  const order = ['name_added_later', ...[...COLUMNS].reverse(), 'boid', 'current_total_amount_new'];
  const file = [
    order.join(','),
    line(order, {
      boid: '737117',
      '6months_average_new': '10.5',
      '6months_qty_average_new': '11',
      '6months_min_new': '9',
      '6months_max_new': '12',
      current_average_new: '99',
      current_total_amount_new: '7',
      current_average_used: '4.25',
      current_qty_average_used: '4',
    }),
    line(order, { boid: '44980-38' }),
    line(order, { boid: 'garbage', current_average_new: '1' }),
  ].join('\n');
  await httpsStub(t, (_c, res) => reply(res, 200, file));
  assert.deepEqual(await all(createBrickowl(access()).brickowlPrices('set')), [
    // Sales first, offers only without a sale: the same order as at BrickLink.
    { boid: '737117', condition: 'N', avg: 10.5, qavg: 11, min: 9, max: 12, quantity: 7 },
    { boid: '737117', condition: 'U', avg: 4.25, qavg: 4, min: 0, max: 0, quantity: 0 },
  ]);
});

test('a price file without the expected columns is an error', async t => {
  await httpsStub(t, (_c, res) => reply(res, 200, 'boid,price\n1,2\n'));
  await assert.rejects(all(createBrickowl(access()).brickowlPrices('set')), /without the columns 6months_average_new/);
});

test('a price file that breaks off is an error', async t => {
  const order = ['boid', ...COLUMNS];
  await httpsStub(t, (_c, res) => {
    res.writeHead(200, { 'content-length': '999999' });
    res.write(`${order.join(',')}\n${line(order, { boid: '1', current_average_new: '2' })}\n`);
    setTimeout(() => res.destroy(), 50);
  });
  await assert.rejects(all(createBrickowl(access()).brickowlPrices('set')));
});

test('a refused price file names the status', async t => {
  await httpsStub(t, (_c, res) => reply(res, 429, 'quota'));
  await assert.rejects(all(createBrickowl(access()).brickowlPrices('part')), { status: 429 });
});

test('a large price file comes in blocks', async t => {
  const order = ['boid', ...COLUMNS];
  const rows = Array.from({ length: 5001 }, (_, i) => line(order, { boid: String(i + 1), current_average_new: 1 }));
  await httpsStub(t, (_c, res) => reply(res, 200, [order.join(','), ...rows].join('\n')));
  const blocks = [];
  for await (const block of createBrickowl(access()).brickowlPrices('part')) blocks.push(block);
  assert.deepEqual(
    blocks.map(b => b.length),
    [5000, 1],
  );
  assert.equal(blocks[1]?.[0]?.boid, '5001');
});
