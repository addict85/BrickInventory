/**
 * The contract is the input validation of the vouchers: it shapes number, PIN and currency into the domain format
 * and rejects with the code of the rule; the service only gets checked values.
 *
 * Counter-checks (measured 15.11.2026, each on its own):
 *   A  in src/contract/vouchers.ts `number: VOUCHER_NUMBER` → `number: z.string()` → red:
 *      “number, PIN and currency arrive in the domain format” and “… unusable values …”
 *   B  in voucherPinOrMask() the mask not let through → red: “when changing the
 *      mask may come back …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAndRequire } = require('../helpers/sources');

const _req = buildAndRequire();
const { routes } = _req('src/contract/vouchers.js');
const create = routes['POST /api/v2/vouchers'].input;
const changeIt = routes['PUT /api/v2/vouchers/:id'].input;

/** The code with which the contract rejects (as the contract router reads it).
 * @param {import('zod').ZodType} schema
 * @param {unknown} body
 */
function code(schema, body) {
  const r = schema.safeParse(body);
  if (r.success) return null;
  const first = /** @type {{ code?: string, params?: { error?: { code?: string } } } | undefined} */ (
    r.error.issues[0]
  );
  return first?.params?.error?.code ?? first?.code;
}

test('number, PIN and currency arrive in the domain format', () => {
  const r = create.parse({ number: '5045 0763-7445', pin: ' 5225 ', amount: 40, currency: 'chf' });
  assert.deepEqual(r, { number: '504507637445', pin: '5225', amount: 40, currency: 'CHF' });
  assert.deepEqual(create.parse({ number: '1234', amount: 1, pin: '', currency: '' }), {
    number: '1234',
    pin: null,
    amount: 1,
    currency: null,
  });
});

test("the contract rejects unusable values with the rule's code", () => {
  assert.equal(code(create, { number: 'abc', amount: 10 }), 'number_invalid');
  assert.equal(code(create, { number: '12', amount: 10 }), 'number_invalid');
  assert.equal(code(create, { number: 1234567, amount: 10 }), 'number_invalid');
  assert.equal(code(create, { number: '1234567', amount: 10, pin: 'ab' }), 'pin_invalid');
  assert.equal(code(create, { number: '1234567', amount: 10, currency: 'Franken' }), 'currency_invalid');
});

test('when changing the mask may come back, empty means remove', () => {
  assert.deepEqual(changeIt.parse({ number: '…1166', pin: '•••' }), { number: '…1166', pin: '•••' });
  assert.deepEqual(changeIt.parse({ pin: '', currency: '' }), { pin: '', currency: '' });
  assert.equal(code(changeIt, { number: '…11' }), 'number_invalid');
  assert.equal(code(changeIt, { pin: '••' }), 'pin_invalid');
});
