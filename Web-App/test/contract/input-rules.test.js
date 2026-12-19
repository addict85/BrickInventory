/**
 * The input rules every route shares (src/contract/input.ts, src/infra/validate.ts): quantities, colors,
 * conditions, item numbers, texts, image addresses and flags, each with its refusal, and how parsedInput()
 * passes a rule's own error on. Without a server: the rules are plain functions.
 *
 * Counter-checks (19.12.2026, each alone):
 *   A  inventoryQuantity without the `+raw > max` bound → red “quantities: digits only …”
 *   B  colorId turns a missing color into 0 → red “colors and conditions …” (0 instead of 9999)
 *   C  parsedInput no longer rethrows the rule's own error → red “parsedInput: the rule's own error …”
 *      (input_invalid instead of value_invalid)
 *   D  optionalImageUrl lets http: through → red “item numbers, texts and image addresses …”
 *   E  toLargeId without the depth bound → red “ids: digits up to the column's range …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { z } = require('zod');
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const I = _req('src/contract/input.js');
const V = _req('src/infra/validate.js');

/** The code of the domain error `f` throws. @param {() => unknown} f */
const refusal = f => {
  try {
    f();
  } catch (e) {
    return /** @type {{ code?: string }} */ (e).code;
  }
  return 'no refusal';
};
/** @param {import('zod').ZodType} schema @param {unknown} raw */
const parsed = (schema, raw) => I.parsedInput(schema, raw);

test('quantities: digits only, inside the bounds', () => {
  assert.equal(I.inventoryQuantity(5), 5);
  assert.equal(I.inventoryQuantity(' 7 '), 7);
  for (const bad of [-1, '-1', { a: 1 }, '1000001', '1.5', null])
    assert.equal(
      refusal(() => I.inventoryQuantity(bad)),
      'value_invalid',
      JSON.stringify(bad),
    );
  assert.equal(
    refusal(() => I.inventoryQuantity(200001)),
    'value_invalid',
    'above the default maximum',
  );
  assert.equal(
    refusal(() => I.inventoryQuantity(0, 1)),
    'value_invalid',
    'below the minimum',
  );
  assert.equal(I.acquisitionQuantity('3'), 3);
  assert.equal(I.acquisitionQuantity('abc'), 1);
  assert.equal(I.acquisitionQuantity('abc', 5), 5);
  assert.equal(I.acquisitionQuantity(null), 1);
  assert.equal(I.acquisitionQuantity(0), 1, 'at least one piece');
  assert.equal(I.acquisitionQuantity(99999), 10000, 'at most ten thousand');
});

test('colors and conditions: a missing color is none, not black', () => {
  assert.equal(I.colorId('15'), 15);
  assert.equal(I.colorId(0), 0);
  assert.equal(I.colorId(undefined), I.NO_COLOR);
  assert.equal(I.colorId('rot'), 9999);
  assert.equal(I.conditionOf('u'), 'U');
  assert.equal(I.conditionOf(' n '), 'N');
  assert.equal(I.conditionOf('x'), 'N');
  assert.equal(I.conditionOf('x', 'U'), 'U');
  assert.equal(I.conditionOf(null), 'N');
  assert.equal(I.optionalCondition('N'), 'N');
  assert.equal(I.optionalCondition('u'), null);
  assert.equal(I.optionalCondition(undefined), null);
  for (const [v, want] of /** @type {[unknown, boolean][]} */ ([
    ['yes', true],
    [' T ', true],
    ['y', true],
    [1, true],
    [true, true],
    ['0', false],
    [0, false],
    [2, false],
    [{}, false],
  ]))
    assert.equal(I.isSparePart(v), want, JSON.stringify(v));
});

test('item numbers, texts and image addresses as schemas', () => {
  const item = I.input.itemNumber('part_number');
  assert.equal(parsed(item, ' 3001 '), '3001');
  assert.equal(
    refusal(() => parsed(item, '')),
    'field_required',
  );
  assert.equal(
    refusal(() => parsed(item, 'a b')),
    'field_number_invalid',
  );
  const optional = I.input.optionalItemNumber('part_number');
  assert.equal(parsed(optional, null), null);
  assert.equal(parsed(optional, '  '), null);
  assert.equal(parsed(optional, '3001'), '3001');
  assert.equal(parsed(optional, undefined), undefined);

  const required = I.input.requiredText(5, 'invalid', 'value_invalid');
  assert.equal(parsed(required, 12), '12', 'a number counts as its digits');
  assert.equal(parsed(required, ' abc '), 'abc');
  for (const bad of ['', 'zu lang', true])
    assert.equal(
      refusal(() => parsed(required, bad)),
      'value_invalid',
      String(bad),
    );

  const text = I.input.text(5);
  assert.equal(parsed(text, '  ab\u0001c  '), 'abc', 'control characters drop out');
  assert.equal(parsed(text, null), null);
  assert.equal(parsed(text, '   '), null);
  assert.equal(parsed(text, 'abcdefgh'), 'abcde', 'truncated, not refused');

  const image = I.input.imageUrl();
  assert.equal(parsed(image, ''), null);
  assert.equal(parsed(image, 'https://cdn.example.org/a.png'), 'https://cdn.example.org/a.png');
  assert.equal(
    refusal(() => parsed(image, 'http://cdn.example.org/a.png')),
    'image_url_not_https',
  );
  assert.equal(
    refusal(() => parsed(image, 'javascript:alert(1)')),
    'image_url_not_https',
  );
  assert.equal(
    refusal(() => parsed(image, 'kein Link')),
    'image_url_invalid',
  );
  assert.equal(
    refusal(() => parsed(image, `https://example.org/${'a'.repeat(2050)}`)),
    'image_url_too_long',
  );
});

test('quantities, colors, deltas and flags as schemas', () => {
  assert.equal(parsed(I.input.quantity(), '4'), 4);
  assert.equal(parsed(I.input.quantityOrNothing(), null), null);
  assert.equal(parsed(I.input.quantityOrNothing(), '3'), 3);
  assert.equal(parsed(I.input.pieceCount(), '2'), 2);
  assert.equal(parsed(I.input.color(), ''), 9999);
  assert.equal(parsed(I.input.color(), undefined), undefined);
  assert.equal(parsed(I.input.colorCode(), '#a1b2c3'), 'A1B2C3');
  assert.equal(parsed(I.input.colorCode(), 'xyz'), null);
  const delta = I.input.quantitiesDelta();
  assert.equal(parsed(delta, null), null);
  assert.equal(parsed(delta, '-12'), -12);
  assert.equal(parsed(delta, undefined), undefined);
  for (const bad of ['12345', true, '1.5'])
    assert.equal(
      refusal(() => parsed(delta, bad)),
      'value_invalid',
      String(bad),
    );
  assert.equal(parsed(I.input.condition(), 'U'), 'U');
  assert.equal(parsed(I.input.condition(), 'x'), null);
  const flag = I.input.flag('active');
  assert.equal(parsed(flag, 'true'), true);
  assert.equal(parsed(flag, 0), false);
  assert.equal(
    refusal(() => parsed(flag, 'ja')),
    'field_not_boolean',
  );
  assert.equal(parsed(I.input.toggleOrNo('active'), undefined), undefined);
});

test("parsedInput: the rule's own error, an object instead of a value, unknown keys", () => {
  assert.equal(
    refusal(() => parsed(I.input.quantity(), 'x')),
    'value_invalid',
  );
  assert.equal(
    refusal(() => parsed(I.input.quantity(), { a: 1 })),
    'input_invalid',
    'an object is no plain value',
  );
  try {
    parsed(z.object({ q: I.input.quantity() }), { q: {} });
    assert.fail('no refusal');
  } catch (e) {
    assert.deepEqual(
      [/** @type {{ code: string }} */ (e).code, /** @type {{ vars: unknown }} */ (e).vars],
      ['input_invalid', { field: 'q' }],
    );
  }
  try {
    parsed(z.strictObject({ a: I.input.text() }), { a: 'x', extra: 1 });
    assert.fail('no refusal');
  } catch (e) {
    assert.deepEqual(
      [/** @type {{ code: string }} */ (e).code, /** @type {{ vars: unknown }} */ (e).vars],
      ['field_unknown', { field: 'extra' }],
    );
  }
  const own = I.input.rule((/** @type {unknown} */ v) => String(v).toUpperCase(), { type: 'string' });
  assert.equal(parsed(own, 'abc'), 'ABC');
});

test("ids: digits up to the column's range, also deep in a body", () => {
  assert.equal(V.idValue(5), 5);
  assert.equal(V.idValue(' 12 '), 12);
  for (const bad of ['-1', 'abc', {}, '2147483648', '12345678901234567', '9007199254740993'])
    assert.equal(V.idValue(bad), null, JSON.stringify(bad));
  assert.equal(V.idValue('50', 10), null, 'above the own bound');
  assert.equal(V.toLargeId({ user_id: 3, name: '99999999999' }), null);
  assert.equal(V.toLargeId({ user_id: 2 ** 31 }), 'user_id');
  assert.equal(V.toLargeId({ items: [{ setIds: ['1', '99999999999'] }] }), 'setIds');
  assert.equal(V.toLargeId({ ids: [1, 2 ** 33] }), 'ids');
  assert.equal(V.toLargeId({ id: '-3' }), null);
  assert.equal(V.toLargeId({ id: 1.5 }), 'id');
  assert.equal(V.toLargeId(null), null);
  assert.equal(V.toLargeId({ a: { id: 2 ** 40 } }), 'id');
  assert.equal(
    V.toLargeId({ a: { b: { c: { d: { e: { f: { g: { id: 2 ** 40 } } } } } } } }),
    null,
    'deeper than six levels is not searched',
  );
});

test('plain readings: JSON, URLs, mail addresses, flags, table lookups', () => {
  assert.deepEqual(V.jsonOrNull('{"a":1}'), { value: { a: 1 } });
  assert.equal(V.jsonOrNull('{'), null);
  assert.equal(V.urlOrNull('https://example.org/')?.host, 'example.org');
  assert.equal(V.urlOrNull('kein Link'), null);
  assert.equal(V.emailValid('a@b.ch'), true);
  for (const bad of ['x<a@b.de>', 'a@b', 5, `${'a'.repeat(250)}@b.ch`, 'a\u0007@b.ch', 'a@b.de,c@d.de'])
    assert.equal(V.emailValid(bad), false, JSON.stringify(bad));
  assert.equal(V.onceDecoded('a%20b'), 'a b');
  assert.equal(V.onceDecoded('%E0%A4%A'), '%E0%A4%A', 'a broken escape stays as it is');
  assert.equal(V.strictBool('true'), true);
  assert.equal(V.strictBool(0), false);
  assert.equal(
    refusal(() => V.strictBool('yes')),
    'field_not_boolean',
  );
  assert.equal(V.isYes(' YES '), true);
  assert.equal(V.isYes('no'), false);
  assert.equal(V.isYes(null), false);
  assert.equal(V.singleValue(['a', 'b']), 'a');
  assert.equal(V.singleValue([]), '');
  assert.equal(V.singleValue([], 'x'), 'x');
  assert.equal(V.singleValue(null, 'd'), 'd');
  assert.equal(V.singleValue(5), '5');
  assert.equal(V.fromTable({ a: 1 }, 'a'), 1);
  assert.equal(V.fromTable({ a: 1 }, ['a']), 1);
  assert.equal(V.fromTable({ a: 1 }, 'constructor'), undefined, 'an inherited member is no entry');
  assert.equal(V.fromTable({ a: 1 }, 'z', 0), 0);
});
