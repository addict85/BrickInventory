/**
 * Remove inline handlers so that `script-src 'unsafe-inline'` can disappear
 * from the CSP (item 2 of the optimization list).
 *
 * Counter-checks of the source-text cases deleted on 08.11.2026, where they run
 * (measured each alone):
 *   CSP without unsafe-inline, img-src without https:, worker-src, no foreign host
 *   in the CSP → sicherheit-querschnitt-db “every response carries …” (directive
 *   spoiled each alone → red); no inline <script> and no foreign host in
 *   the delivered page → there “the delivered page …” (red with an
 *   inserted inline script or foreign stylesheet).
 *   Handlers from index.html and templates registered, dispatcher included,
 *   arguments/data-val/this, capture of image errors, retry, mode
 *   “keep”, log window without inline script → aktionen-dispatcher-
 *   oberflaeche (counter-checks A–H there); the placeholder mode →
 *   images-placeholder.test.js.
 */
const { isAppModule } = require('../scripts/build-frontend');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUB = path.join(__dirname, '..', 'public');
const HTML = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
const ACT = fs.readFileSync(path.join(PUB, 'js', 'actions.js'), 'utf8');
const JS_FILES = fs.readdirSync(path.join(PUB, 'js')).filter(f => isAppModule(f));

test('no more inline handlers anywhere — neither in index.html nor in the templates', () => {
  // Important: (?<!data-) excludes data-onerror, and the pattern requires ="
  // — el.onclick = fn in JavaScript is CSP-compliant and may stay.
  const RE = /(?<!data-)\bon(click|change|input|blur|keydown|error|load|submit|mouseenter|mouseleave)=\\?"/g;
  // Remove comments: the documentation in aktionen.js quotes the old
  // handlers ("War: onclick=…") and would otherwise trigger the check itself.
  const strip = t => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/[^\n]*$/gm, '');
  const found = [];
  for (const [name, src] of [
    ['index.html', HTML],
    ...JS_FILES.concat(['actions.js']).map(f => [f, fs.readFileSync(path.join(PUB, 'js', f), 'utf8')]),
  ]) {
    for (const m of strip(src).matchAll(RE)) found.push(`${name}: ${m[0]}`);
  }
  assert.deepEqual(found, [], `Still ${found.length} inline handlers — with them the closed CSP would be an outage`);
});

test('no style attribute and no <style> in the markup — except the start skeleton, which the CSP allows by hash', () => {
  // Counter-check: a data-style in index.html back as style= → red.
  const strip = t =>
    require('./helpers/sources')
      .withoutHtmlComments(t)
      .replace(/<style id="start-style">[\s\S]*?<\/style>/, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/[^\n]*$/gm, '');
  const found = [];
  for (const [name, src] of [
    ['index.html', HTML],
    ['logviewer.js', fs.readFileSync(path.join(PUB, 'js', 'logviewer.js'), 'utf8')],
    ...JS_FILES.map(f => [f, fs.readFileSync(path.join(PUB, 'js', f), 'utf8')]),
  ]) {
    for (const m of strip(src).matchAll(/(?<![-\w])style=\\?["']|<style[\s>]/g)) found.push(`${name}: ${m[0]}`);
    // A value with ${…} is not on the allow list and would have no effect;
    // only the building blocks pass on the style parameter of their caller.
    for (const m of src.matchAll(/data-style="([^"]*\$\{[^"]*)"/g))
      if (!/^\$\{(esc\()?o\.(style|rowsStyle|valueStyle)\)?\}$/.test(m[1])) found.push(`${name}: data-style="${m[1]}"`);
  }
  assert.deepEqual(found, []);
});

test('the dispatcher gets by without eval', () => {
  // Comments out: the explanatory text names "kein eval, kein new Function" and
  // would otherwise trigger the check itself.
  const code = ACT.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(
    code,
    /\beval\s*\(|new Function/,
    "An eval() would require 'unsafe-eval' and so create the same problem",
  );
  // The typeof check moved with the registry to js/registry.js
  // (resolveAction) — the dispatcher only calls it now.
  const REG = fs.readFileSync(path.join(PUB, 'js', 'registry.js'), 'utf8');
  assert.match(REG, /typeof fn === 'function'/, 'The name must be resolved and checked');
  assert.match(
    ACT,
    /console\.warn\('\[actions\] unknown handler:'/,
    'A typo in the handler name must be noticed, not silently do nothing',
  );
});

test('hover effects live in the stylesheet', () => {
  const css = fs.readFileSync(path.join(PUB, 'styles.css'), 'utf8');
  assert.match(css, /\.hover-row:hover/, 'The former onmouseenter/onmouseleave attributes need a CSS equivalent');
});

test('delete buttons on tiles carry a trash can, no ✕', () => {
  const core = require('./helpers/sources').coreSource();
  assert.match(core, /const TRASH_ICON_SVG/, 'Icon is missing');
  // currentColor: the same path serves white on red background (.delbtn) and red
  // on light background (.bd) — no second version needed.
  assert.match(core, /stroke="currentColor"/, 'The icon must inherit the color');

  // The rule instead of the count
  const EXCEPTION = new Set(['delInstr']);
  let exceptionsSeen = 0;

  // The self-proof counts across ALL files, not per file
  let buttonsTotal = 0;
  for (const file of [
    'collection.js',
    'set-cards.js',
    'sets-table.js',
    'parts.js',
    'parts-cards.js',
    'minifigs.js',
    'fig-cards.js',
    'manual-items.js',
    'set-detail.js',
    'set-instructions.js',
  ]) {
    const src = fs.readFileSync(path.join(PUB, 'js', file), 'utf8');
    // `del\w*` and not `delete\w*`: the gallery tile calls `delSetStop`.
    // With the narrower pattern the search found NOTHING there — and the self-proof
    // reported exactly that instead of running through green.
    const buttonList = [...src.matchAll(/<button[^>]*data-click="del\w*"[\s\S]{0,400}?<\/button>/g)].map(m => m[0]);
    buttonsTotal += buttonList.length;
    let found = 0;
    for (const k of buttonList) {
      const name = (k.match(/data-click="(del\w*)"/) || [])[1];
      if (EXCEPTION.has(name)) {
        found++;
        continue;
      }
      assert.match(
        k,
        /\$\{TRASH_ICON_SVG\}/,
        `${file}: a delete button without a trash icon — ` +
          `the same action should look the same everywhere:\n${k.slice(0, 160)}`,
      );
    }
    exceptionsSeen += found;
  }
  assert.ok(buttonsTotal >= 1, 'Not a single delete button found — pattern outdated?');

  // A line that nobody needs anymore is a permission that nobody
  // checks — the same rule as in the other guards of this tree.
  assert.equal(
    exceptionsSeen,
    EXCEPTION.size,
    `${exceptionsSeen} of ${EXCEPTION.size} exceptions found — one of them ` +
      'no longer describes a button and should be removed.',
  );

  // The affected buttons may no longer contain ✕
  const gallery = fs.readFileSync(path.join(PUB, 'js', 'set-cards.js'), 'utf8');
  assert.doesNotMatch(gallery, /class="delbtn"[^>]*>✕/, 'Set tile still shows ✕');

  // The trash on the tile is a mouse path and hidden from assistive
  // technology (otherwise there would be a button inside a button); deleting via keyboard goes
  // via the detail dialog. A title tells the mouse what it does.
  assert.match(
    gallery,
    /<span class="delbtn" data-click="delSetStop"(?:\$\{genuine\(\)\})? aria-hidden="true"[^>]*title=/,
    'Set tile: trash icon not hidden',
  );
  const figs = fs.readFileSync(path.join(PUB, 'js', 'minifigs.js'), 'utf8');
  assert.match(
    figs,
    /<span class="delbtn" data-click="deleteManualFigStop"(?:\$\{genuine\(\)\})? aria-hidden="true"[^>]*title=/,
    'Minifig tile: trash icon not hidden',
  );

  // Uniform pattern across all three tables: .ca as hover container with
  // .delbtn inside. Previously the minifigure button was a "btn bd" with its own
  // inline style and permanently visible, parts had none at all.
  for (const [file, expected] of /** @type {[string, number][]} */ ([
    ['set-cards.js', 1],
    ['parts.js', 1],
    ['minifigs.js', 1],
    ['fig-cards.js', 1],
  ])) {
    const src = fs.readFileSync(path.join(PUB, 'js', file), 'utf8');
    const n = (src.match(/<div class="ca"><(?:button|span) class="delbtn"/g) || []).length;
    assert.equal(n, expected, `${file}: ${n} instead of ${expected} tile delete buttons in the .ca/.delbtn pattern`);
  }

  // The hover applies to set AND manual tiles, and without a pointing device
  // the button stays visible — otherwise deleting by touch would not be reachable.
  const css = fs.readFileSync(path.join(PUB, 'styles.css'), 'utf8');
  // .mk-row has been in it since 24.09.: the wishlist row carries
  // the same trash at the top right and needs the same fade-in.
  assert.match(
    css,
    /\.sc:hover \.ca, \.man-tile:hover \.ca, \.mk-row:hover \.ca\{opacity:1\}/,
    'Manual tiles or the wanted-list row do not show the delete button on hover',
  );
  assert.match(
    css,
    /@media \(hover: none\)\{ \.ca\{opacity:1\} \}/,
    'Without a pointing device the delete button would stay unreachable',
  );

  const i18n = require('./helpers/sources').i18nAll();
  assert.match(i18n, /'figs\.delete':\s*'Minifigur löschen'/, 'DE label is missing');
  assert.match(i18n, /'figs\.delete':\s*'Delete minifigure'/, 'EN label is missing');
});

test('the delete button has its own version per theme', () => {
  // What this test NO longer checks
  const css = fs.readFileSync(path.join(PUB, 'styles.css'), 'utf8');
  const brick = fs.readFileSync(path.join(PUB, 'themes', 'brick.css'), 'utf8');

  const del = css.slice(css.indexOf('.delbtn{'), css.indexOf('.delbtn svg'));

  // 1) own version per design
  assert.ok(del.length > 0, 'styles.css has no .delbtn rule');
  assert.match(
    brick,
    /\[data-theme="brick"\] \.sc \.delbtn\{/,
    'The brick design needs its own version — otherwise the light button sits on the dark bar',
  );
  assert.match(
    brick,
    /\[data-theme="brick"\] \.sc \.delbtn:hover\{/,
    'The hover needs its own version in the brick design too',
  );

  // 2) Fokusring
  assert.match(del, /\.delbtn:focus-visible\{outline/, 'Without a focus ring the button is invisible to the keyboard');

  // 3) token instead of literal — which token does not matter to the test
  for (const [name, src] of [
    ['styles.css', del],
    ['brick.css', brick],
  ]) {
    assert.doesNotMatch(src, /#ef4444/, `${name}: use --r500 instead of a literal`);
    assert.doesNotMatch(src, /rgba\(239,\s*68,\s*68/, `${name}: use --r500 instead of a literal`);
  }
});

test('the font files really are in the tree', () => {
  // A fonts.css whose woff2 files are missing is worse than the old state:
  // the browser first waits for a 404 and then falls back to system fonts
  // — visible only in production, not in the type check.
  const dir = path.join(__dirname, '..', 'public', 'vendor', 'fonts');
  const css = fs.readFileSync(path.join(dir, 'fonts.css'), 'utf8');
  const refs = [...css.matchAll(/url\(\.\/([^)]+)\)/g)].map(m => m[1]);
  assert.ok(refs.length >= 2, 'fonts.css refers to no files');
  for (const rel of refs) {
    assert.ok(fs.existsSync(path.join(dir, rel)), `Font file is missing: ${rel}`);
  }
  // The license texts belong to it (SIL OFL) — as with vendor/qrcode.
  const licenses = fs.readdirSync(dir).filter(f => f.startsWith('LICENSE'));
  assert.ok(licenses.length >= 2, 'The font licenses are missing next to the files');
});

test('external links open without access to the opener window', () => {
  // A target="_blank" without rel="noopener" gives the opened page access to
  // the own window via window.opener — it can redirect it
  // (tabnabbing). Modern browsers now set noopener for _blank by
  // themselves; older ones and embedded WebViews do not, and the code set it on …
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const without = [...html.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)]
    .map(m => m[0])
    .filter(tag => !/rel="[^"]*noopener/.test(tag));
  assert.deepEqual(without, [], `target="_blank" without rel="noopener": ${without.join(' | ')}`);
});
