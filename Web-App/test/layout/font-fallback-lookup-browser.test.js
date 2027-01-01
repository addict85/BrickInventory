'use strict';

/**
 * Text in the app's fonts costs no search for a system font. Inside one family, a face that is not loaded
 * makes Chrome look one up for every font size on the page, and each lookup blocks the main thread of the
 * start. So the special characters (-ext files) are families of their own behind the base family.
 * Measured in the real Chrome with the real stylesheets: the trace names every lookup.
 *
 * Counter-checks (measured 01.01.2027, each alone):
 *   A  'Plus Jakarta Sans Ext' called 'Plus Jakarta Sans' again in fonts.css → red “standard: 12 font sizes
 *      looked up a system font”
 *   B  'Plus Jakarta Sans Ext' taken out of --font in styles.css → red “standard: special characters are
 *      drawn with a system font”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chrome, launchChrome, cdp } = require('../helpers/app-browser');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const STYLES = ['/vendor/fonts/fonts.css', '/tokens.css', '/styles.css', '/themes/noppe.css'];
/** @type {Record<string, string>} */
const TYPES = { '.css': 'text/css', '.woff2': 'font/woff2' };

/** The app's stylesheets and fonts behind one empty page. @param {import('node:test').TestContext} t */
async function serve(t) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (url === '/') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(`<!doctype html>${STYLES.map(s => `<link rel="stylesheet" href="${s}">`).join('')}<body></body>`);
      return;
    }
    const file = path.join(PUBLIC, url);
    if (!fs.existsSync(file)) res.statusCode = 404;
    res.setHeader('content-type', TYPES[path.extname(file)] ?? 'application/octet-stream');
    res.end(res.statusCode === 404 ? '' : fs.readFileSync(file));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', () => r(undefined)));
  t.after(() => server.close());
  return `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/`;
}

test('text in the fonts of the app looks up no system font', async t => {
  const bin = chrome();
  if (!bin) {
    t.skip('no Chrome found');
    return;
  }
  const { wsUrl } = await launchChrome(bin, fn => t.after(fn));
  const page = await cdp(wsUrl);
  t.after(() => page.close());
  const url = await serve(t);
  await page.tab('DOM.enable');
  await page.tab('CSS.enable');

  for (const [design, font] of Object.entries({ standard: 'Plus Jakarta Sans', noppe: 'Nunito' })) {
    await page.tab('Page.navigate', { url });
    await page.evaluate(`new Promise(r => document.readyState === 'complete' ? r() : addEventListener('load', r))
      .then(() => { document.documentElement.dataset.theme = '${design}'; return document.fonts.load('14px "${font}"'); })
      .then(() => document.fonts.ready).then(() => {})`);

    /** @type {{ name: string }[]} */
    const trace = [];
    const collect = (/** @type {import('../helpers/app-browser').CdpEvent} */ d) =>
      d.method === 'Tracing.dataCollected' && trace.push(...d.params.value);
    page.listener.push(collect);
    await page.tab('Tracing.start', { traceConfig: { includedCategories: ['fonts', 'devtools.timeline'] } });
    await page.evaluate(`document.body.innerHTML = Array.from({ length: 12 }, (_, i) =>
      '<p style="font-size:' + (11.3 + i * 0.7) + 'px">Teile und Minifiguren</p>').join(''); document.body.offsetHeight`);
    const complete = new Promise(r => page.listener.push(d => d.method === 'Tracing.tracingComplete' && r(undefined)));
    await page.tab('Tracing.end');
    await complete;
    page.listener.splice(page.listener.indexOf(collect), 1);
    assert.ok(
      trace.some(e => e.name === 'Layout'),
      'the trace holds the layout',
    );
    const lookups = trace.filter(e => e.name === 'FontCache::GetFontPlatformData').length;
    assert.equal(lookups, 0, `${design}: ${lookups} font sizes looked up a system font`);

    await page.evaluate(`document.body.innerHTML = '<p id="special">Łódź</p>'; document.body.offsetHeight;
      document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 50))))`);
    const { root } = await page.tab('DOM.getDocument');
    const { nodeId } = await page.tab('DOM.querySelector', { nodeId: root.nodeId, selector: '#special' });
    const { fonts } = await page.tab('CSS.getPlatformFontsForNode', { nodeId });
    assert.ok(
      fonts.every((/** @type {{ isCustomFont: boolean }} */ f) => f.isCustomFont),
      `${design}: special characters are drawn with a system font: ${JSON.stringify(fonts)}`,
    );
  }
});
