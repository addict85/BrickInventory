/**
 * Outgoing redirects: limited, only https, without secrets.
 *
 * Counter-checks (08.12.2026), in nextRedirect() (src/infra/externalAddresses.ts):
 *   A  headers kept on every host instead of only the same one → red: “a redirect does not take
 *      the key along to a foreign host”
 *   B  the https check removed → red: “a downgrade to http is not followed”
 * The host list has its own counter-checks further down.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { nextRedirect, hostAllowed, REDIRECT_LIMIT, ALLOWED_IMAGE_HOSTS, ALLOWED_DOWNLOAD_HOSTS } = _req(
  'src/infra/externalAddresses.js',
);

const HEADER = { Authorization: 'key GEHEIM', 'User-Agent': 'test' };

test('a redirect does not take the key along to a foreign host', () => {
  const w = nextRedirect('https://rebrickable.com/a', 'https://angreifer.tld/b', HEADER);
  assert.ok(w, 'The redirect itself is allowed — just without the secret');
  assert.equal(w.url, 'https://angreifer.tld/b');
  assert.equal(w.headers.Authorization, undefined, 'The API key must not survive a host change');
  assert.equal(
    w.headers['User-Agent'],
    'test',
    'Everything else stays — otherwise the CDN locks us out for a missing User-Agent',
  );
});

test('on the same host the key stays', () => {
  // Otherwise the rule would be unusable: rebrickable.com redirects within its
  // own addresses (slash at the end), and without a key
  // a 401 would come back there.
  const w = nextRedirect('https://rebrickable.com/a', 'https://rebrickable.com/a/', HEADER);
  assert.equal(w.headers.Authorization, 'key GEHEIM');
});

test('a downgrade to http is not followed', () => {
  assert.equal(
    nextRedirect('https://rebrickable.com/a', 'http://rebrickable.com/a', HEADER),
    null,
    'Otherwise the same key goes out in plain text',
  );
  // Checked positively for https, not negatively for http: a deny list
  // forgets a scheme at some point.
  for (const evil of ['file:///etc/passwd', 'ftp://x.tld/a', 'data:text/plain,x'])
    assert.equal(nextRedirect('https://rebrickable.com/a', evil, HEADER), null, `${evil} must not be followed`);
});

test('a relative redirect target is resolved', () => {
  // A Location header MAY be a mere path (RFC 9110). Before, that ran
  // into `new URL(location)` and thus into an "Invalid URL" — rightly
  // rejected, but for the wrong reason: a valid redirect did not come
  // an.
  const w = nextRedirect('https://rebrickable.com/sets/123/', '/sets/123-1/', HEADER);
  assert.equal(w.url, 'https://rebrickable.com/sets/123-1/');
  assert.equal(w.headers.Authorization, 'key GEHEIM', 'Same host — the key stays');
});

test('without a Location header there is no target', () => {
  assert.equal(nextRedirect('https://rebrickable.com/a', undefined, HEADER), null);
  assert.equal(nextRedirect('https://rebrickable.com/a', '', HEADER), null);
});

test('with a host list the redirect target counts as well', () => {
  // The file download checks the host on EVERY hop, because it delivers what it
  // fetched (data/instructions/ is retrievable for logged-in users).
  assert.equal(
    nextRedirect('https://cdn.rebrickable.com/a.pdf', 'https://angreifer.tld/a.pdf', HEADER, ALLOWED_DOWNLOAD_HOSTS),
    null,
    'Otherwise the server fetches an arbitrary address and returns it',
  );
  assert.ok(
    nextRedirect('https://cdn.rebrickable.com/a.pdf', 'https://www.lego.com/a.pdf', HEADER, ALLOWED_DOWNLOAD_HOSTS),
    'Instructions live at lego.com — they must keep arriving',
  );
});

test('the host check does not fall for an appended name', () => {
  // The same trap as with the bearer token of the app and with the update address:
  // a mere endsWith() without the dot in front.
  assert.ok(hostAllowed('https://cdn.rebrickable.com/x', ALLOWED_IMAGE_HOSTS));
  assert.ok(hostAllowed('https://rebrickable.com/x', ALLOWED_IMAGE_HOSTS));
  for (const evil of [
    'https://evil-rebrickable.com/x',
    'https://rebrickable.com.angreifer.tld/x',
    'https://xlego.com/x',
    'https://lego.com.angreifer.tld/x',
  ])
    assert.ok(!hostAllowed(evil, ALLOWED_DOWNLOAD_HOSTS), `${evil} must not pass`);
  // Unparsable means do NOT fetch — and not: throw.
  assert.equal(hostAllowed('kein-url', ALLOWED_IMAGE_HOSTS), false);
});

/**
 * Port, userinfo and bucket subdomains.
 *
 * Counter-checks (measured 01.11.2026, each on its own):
 *   `u.hostname === h` instead of `u.host === h` → red at „:22"
 *   userinfo check removed → red at „evil.com@"
 *   additionally `u.host.endsWith('.' + h)` (old suffix) → red at „x.bdpinstructions"
 */
test('host check: only default port, no userinfo, bucket exact', () => {
  for (const good of [
    'https://cdn.rebrickable.com/x',
    'https://cdn.rebrickable.com:443/x',
    'https://www.lego.com/cdn/a.pdf',
    'https://assets.lego.com/a.pdf',
  ])
    assert.ok(hostAllowed(good, ALLOWED_DOWNLOAD_HOSTS), `${good} must be allowed`);
  for (const evil of ['https://cdn.rebrickable.com:22/', 'https://cdn.rebrickable.com:8443/x'])
    assert.ok(!hostAllowed(evil, ALLOWED_IMAGE_HOSTS), `${evil}: fremder Port`);
  for (const evil of ['https://evil.com@cdn.rebrickable.com/', 'https://a:b@cdn.rebrickable.com/'])
    assert.ok(!hostAllowed(evil, ALLOWED_IMAGE_HOSTS), `${evil}: Userinfo`);
  for (const evil of ['https://x.bdpinstructions.s3.amazonaws.com/a.pdf', 'https://x.cdn.rebrickable.com/a.png'])
    assert.ok(!hostAllowed(evil, ALLOWED_DOWNLOAD_HOSTS), `${evil}: subdomain`);
});

/**
 * The instructions of the BrickLink Designer Program.
 */
test('the BDP bucket may be fetched — but only it', () => {
  assert.ok(
    hostAllowed('https://bdpinstructions.s3.amazonaws.com/11010.pdf', ALLOWED_DOWNLOAD_HOSTS),
    'The fallback in src/instructions/instructions.ts builds exactly this address — rejecting it here ' +
      'means letting it be built and then run into nothing',
  );

  // And NOT half the provider
  for (const foreign of [
    'https://amazonaws.com/x.pdf',
    'https://s3.amazonaws.com/x.pdf',
    'https://boeser-eimer.s3.amazonaws.com/x.pdf',
    'https://bdpinstructions.s3.amazonaws.com.angreifer.tld/x.pdf',
  ]) {
    assert.ok(
      !hostAllowed(foreign, ALLOWED_DOWNLOAD_HOSTS),
      `${foreign} must not pass — otherwise every foreign bucket is allowed`,
    );
  }

  // And the image list stays untouched: PDFs come from there, no images.
  assert.ok(
    !hostAllowed('https://bdpinstructions.s3.amazonaws.com/11010.pdf', ALLOWED_IMAGE_HOSTS),
    'The PDF bucket has no business in the IMAGE list — the image proxy ' +
      'serves to the browser, and that is a different question',
  );
});

test('the limit is the one downloadFile already had', () => {
  // Self-proof: the number comes from the tree, not from the header. It stood
  // as `redirects > 5` in downloadFile before.
  assert.equal(REDIRECT_LIMIT, 5);
});
