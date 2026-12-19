/**
 * Which address the server may connect to (src/infra/targetAddress.ts): a public fetch never reaches the
 * own networks, the mail server may sit in the operator's network but not in the container's, and an IPv4
 * address hidden in IPv6 notation (mapped, NAT64, compatible) is checked as the IPv4 address it is.
 * Without a network: IP literals resolve locally, the interfaces are handed in.
 *
 * Counter-checks (19.12.2026, each alone):
 *   A  normalized() without the NAT64 case → red “the mail server: never link-local …” (64:ff9b:: passed)
 *   B  mailServerAddress skips the container's own networks → red “in a container: not the own networks …”
 *   C  publicLookup hands back blocked addresses → red “publicLookup: only public addresses …”
 *   D  resolveOn without the IPv4 preference → red “resolveOn: an IP literal …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const T = _req('src/infra/targetAddress.js');

/** One container interface each for IPv4 and IPv6, loopback and one without cidr. */
const INTERFACES = {
  eth0: [
    {
      address: '172.18.0.3',
      netmask: '255.255.0.0',
      family: 'IPv4',
      mac: '02:42:ac:12:00:03',
      internal: false,
      cidr: '172.18.0.3/16',
    },
    {
      address: 'fd00::2',
      netmask: 'ffff:ffff:ffff:ffff::',
      family: 'IPv6',
      mac: '02:42:ac:12:00:03',
      internal: false,
      cidr: 'fd00::2/64',
      scopeid: 0,
    },
  ],
  lo: [
    {
      address: '127.0.0.1',
      netmask: '255.0.0.0',
      family: 'IPv4',
      mac: '00:00:00:00:00:00',
      internal: true,
      cidr: '127.0.0.1/8',
    },
  ],
  odd: [
    {
      address: '10.9.9.9',
      netmask: '255.0.0.0',
      family: 'IPv4',
      mac: '',
      internal: false,
      cidr: /** @type {string | null} */ (null),
    },
  ],
};

/** @param {string} ip @param {boolean} inContainer */
const mail = (ip, inContainer) => T.mailServerAddress(ip, { inContainer, interfaces: INTERFACES });

test('the mail server: never link-local, also not in IPv6 notation', () => {
  assert.equal(T.mailServerAddress('kein-ip'), false);
  assert.equal(T.mailServerAddress('169.254.169.254'), false, 'the cloud metadata service');
  for (const hidden of ['::ffff:169.254.169.254', '64:ff9b::a9fe:a9fe', '::a9fe:a9fe', '::'])
    assert.equal(mail(hidden, false), false, hidden);
  assert.equal(mail('::ffff:10.0.0.5', false), true, 'a private mail server outside a container');
  assert.equal(mail('127.0.0.1', false), true, 'without a container loopback is a local mail server');
  assert.equal(mail('::1', false), true);
});

test('in a container: not the own networks, not loopback, the rest of the LAN yes', () => {
  assert.equal(mail('127.0.0.1', true), false);
  assert.equal(mail('::1', true), false);
  assert.equal(mail('172.18.5.5', true), false, 'the database network of the container');
  assert.equal(mail('fd00::9', true), false);
  assert.equal(mail('::ffff:172.18.0.7', true), false);
  assert.equal(mail('192.168.1.10', true), true);
  assert.equal(mail('fd01::9', true), true);
  assert.equal(mail('10.9.9.9', true), true, 'an interface without cidr blocks nothing');
});

/** @param {string} host @param {import('node:dns').LookupOptions} opt */
const lookup = (host, opt) =>
  new Promise(done =>
    T.publicLookup(
      host,
      opt,
      (/** @type {{ code?: string } | null} */ err, /** @type {unknown} */ address, /** @type {unknown} */ family) =>
        done({ code: err?.code ?? null, address, family }),
    ),
  );

test('publicLookup: only public addresses, as one or as a list', async () => {
  assert.deepEqual(await lookup('8.8.8.8', {}), { code: null, address: '8.8.8.8', family: 4 });
  assert.deepEqual(await lookup('8.8.8.8', { all: true }), {
    code: null,
    address: [{ address: '8.8.8.8', family: 4 }],
    family: undefined,
  });
  assert.deepEqual(await lookup('::ffff:8.8.8.8', {}), { code: null, address: '::ffff:8.8.8.8', family: 6 });
  for (const blocked of ['10.0.0.1', '127.0.0.1', '192.0.2.1', '::ffff:192.168.0.1', '2001:db8::1', 'fe80::1'])
    assert.equal(/** @type {{ code: unknown }} */ (await lookup(blocked, {})).code, 'ETARGETLOCKED', blocked);
});

test('resolveOn: an IP literal is checked as it is, a name resolves once', async () => {
  assert.equal(await T.resolveOn('192.0.2.7', () => true), '192.0.2.7');
  await assert.rejects(
    T.resolveOn('192.0.2.7', () => false),
    { code: 'ETARGETLOCKED' },
  );
  assert.equal(await T.resolveOn('localhost', () => true), '127.0.0.1', 'IPv4 first');
  await assert.rejects(
    T.resolveOn('localhost', () => false),
    { code: 'ETARGETLOCKED' },
  );
});
