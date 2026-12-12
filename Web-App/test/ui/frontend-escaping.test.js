/**
 * Static XSS regression test for public/js/.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const JS_DIR = path.join(__dirname, '..', '..', 'public', 'js');

// The helpers themselves, not rebuilt: escaping.js is DOM-free and loads in Node.
const helper = import(require('node:url').pathToFileURL(path.join(JS_DIR, 'core/escaping.js')).href);
const loadHelpers = () => helper;

test('esc() neutralizes all HTML metacharacters incl. apostrophe', async () => {
  const { esc } = await loadHelpers();
  assert.equal(esc('<script>'), '&lt;script&gt;');
  assert.equal(esc('a"b'), 'a&quot;b');
  assert.equal(esc("a'b"), 'a&#39;b');
  assert.equal(esc('a&b'), 'a&amp;b');
  assert.equal(esc(null), '');
  assert.equal(esc(undefined), '');
});

// Counter-check (08.11.2026): “\\” and control characters removed from the regex of safeUrl() → red: “/\\host” got through.
test('safeUrl() only lets same origin, http(s) and image data through', async () => {
  const { safeUrl } = await loadHelpers();
  for (const good of [
    '/img/a.png',
    '/',
    'https://cdn.example/a.png',
    'http://x/y',
    'data:image/png;base64,AAAA',
    ' /pfad ',
  ])
    assert.equal(safeUrl(good), good.trim(), `„${good}“ wrongly rejected`);
  for (const badOne of [
    '//evil.example/x',
    '/\\evil.example/x',
    '/\\\\evil.example',
    '/\t/evil.example',
    '/\n/evil.example',
    'javascript:alert(1)',
    'https:\\\\evil.example',
    'ftp://x',
    'evil.example',
    '',
    null,
    undefined,
  ])
    assert.equal(safeUrl(badOne), '', `„${badOne}“ got through`);
});

test('escJs() does not break out of onclick="fn(\'…\')"', async () => {
  const { escJs } = await loadHelpers();
  // The classic breakout: an apostrophe closes the JS string, code afterwards.
  const payload = "');alert(1);//";
  const out = escJs(payload);
  assert.ok(!/(^|[^\\])'/.test(out), `apostrophe not escaped: ${out}`);
  assert.ok(!out.includes('<'), 'Angle bracket not escaped');
  // A backslash must be doubled, otherwise it neutralizes the following \'
  assert.equal(escJs('a\\'), 'a\\\\');
});

test('escUrl() only lets relative paths and http(s) through', async () => {
  const { escUrl } = await loadHelpers();
  assert.equal(escUrl('https://cdn.rebrickable.com/x.jpg'), 'https://cdn.rebrickable.com/x.jpg');
  assert.equal(escUrl('/data/part_images/x.jpg'), '/data/part_images/x.jpg');
  assert.equal(escUrl('javascript:alert(1)'), '');
  assert.equal(escUrl('  JaVaScRiPt:alert(1)'), '');
  assert.equal(escUrl('//evil.tld/x.jpg'), '', 'a protocol-relative URL must go');
  assert.equal(escUrl(''), '');
  // Attribute breakout via a quote in the URL
  assert.ok(!escUrl('https://a/" onerror="alert(1)').includes('"'));
});

test('escHex() exclusively accepts 6 hex digits', async () => {
  const { escHex } = await loadHelpers();
  assert.equal(escHex('FF0000'), '#FF0000');
  assert.equal(escHex('#00ff00'), '#00ff00');
  assert.equal(escHex('red;background:url(x)'), 'var(--s300)');
  assert.equal(escHex(null, 'var(--s50)'), 'var(--s50)');
});
