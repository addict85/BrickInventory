/**
 * The rules of a device access that need no database (src/account/deviceAuth/deviceToken.ts): the network
 * area stored instead of the address, when a swap is due or required, which runtime a QR choice means and
 * how far it is bounded, and whether an access id belongs to the request's token. Plus the two country
 * rules of the gift-card lookup and its redaction (src/vouchers/balanceLookup.ts).
 *
 * Counter-checks (19.12.2026, each alone):
 *   A  ipArea without filling the groups left of "::" → red “ipArea: /24 for IPv4 …” ('2001:db8::/48' broken)
 *   B  rotationRequired without `never_expires` → red “rotation: due after 30 days …”
 *   C  runtimeDays reads the table directly → red “runtimes: QR choices …” ('constructor' gave a function)
 *   D  redact keeps the PIN → red “gift cards: country …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const D = _req('src/account/deviceAuth/deviceToken.js');
const B = _req('src/vouchers/balanceLookup.js');

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 19);

test('ipArea: /24 for IPv4, /48 for IPv6, nothing for the rest', () => {
  for (const [ip, want] of /** @type {[string | null | undefined, string | null][]} */ ([
    [null, null],
    [undefined, null],
    ['', null],
    ['203.0.113.77', '203.0.113.0/24'],
    ['::FFFF:198.51.100.9', '198.51.100.0/24'],
    ['localhost', null],
    ['2001:db8:abcd:12::1', '2001:db8:abcd::/48'],
    ['2001:0DB8::1', '2001:db8:0::/48'],
    ['::1', '0:0:0::/48'],
    ['2001:db8', null],
    ['2001:db8:zzzz::1', null],
  ]))
    assert.equal(D.ipArea(ip), want, String(ip));
});

test('rotation: due after 30 days, required after 60 only for an unlimited access', () => {
  /** @param {number} days @param {boolean} [unlimited] */
  const user = (days, unlimited = false) => ({ rotated_at: new Date(NOW - days * DAY), never_expires: unlimited });
  assert.equal(D.rotationDue(user(31), NOW), true);
  assert.equal(D.rotationDue(user(29), NOW), false);
  assert.equal(D.rotationDue({ rotated_at: null }, NOW), false, 'never swapped: no age');
  assert.equal(D.rotationRequired(user(61, true), NOW), true);
  assert.equal(D.rotationRequired(user(59, true), NOW), false);
  assert.equal(D.rotationRequired(user(61), NOW), false);
});

test('runtimes: QR choices, bounded by the configured maximum', () => {
  for (const [choice, want] of /** @type {[unknown, number | null][]} */ ([
    [undefined, null],
    [null, null],
    ['', null],
    ['1m', 30],
    ['6m', 180],
    ['unbegrenzt', 0],
    ['constructor', null],
    ['3w', null],
  ]))
    assert.equal(D.runtimeDays(choice), want, String(choice));
  const k = { config: { tokenMaxDays: 90 } };
  assert.equal(D.tokenDays(k, null), 90);
  assert.equal(D.tokenDays(k, 0), 90, 'the old unlimited choice means the bound');
  assert.equal(D.tokenDays(k, -5), 90);
  assert.equal(D.tokenDays(k, 30), 30);
  assert.equal(D.tokenDays(k, 400), 90);
  assert.equal(D.escapeLike(null), '');
  assert.equal(D.escapeLike('a\\b'), 'a\\\\b');
});

test('an access id belongs to the token whose digest it starts', () => {
  const digest = D.tokenDigest('geheimes-token');
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(D.ownAccess('geheimes-token', digest.slice(0, 12)), true);
  assert.equal(D.ownAccess('anderes-token', digest.slice(0, 12)), false);
  assert.equal(D.ownAccess(null, digest.slice(0, 12)), false);
});

test('gift cards: country from the currency, allowed countries, redaction', () => {
  for (const [currency, want] of /** @type {[string | null, string][]} */ ([
    ['CHF', 'de-CH'],
    ['EUR', 'de-DE'],
    ['GBP', 'en-GB'],
    ['USD', 'en-US'],
    ['SEK', 'de-CH'],
    [null, 'de-CH'],
  ]))
    assert.equal(B.countryForCurrency(currency), want, String(currency));
  assert.equal(B.countryAllowed('fr-FR'), true);
  assert.equal(B.countryAllowed('xx-XX'), false);
  assert.equal(B.countryAllowed(null), false);
  assert.equal(
    B.redact('Karte 6123456789012345 PIN 4711 abgelehnt', '6123456789012345', '4711'),
    'Karte …2345 PIN … abgelehnt',
  );
  assert.equal(B.redact('Karte 123', '123', null), 'Karte 123', 'a number under four digits is left');
  assert.equal(B.redact(/** @type {string} */ (/** @type {unknown} */ (undefined)), '6123456789012345', null), '');
});
