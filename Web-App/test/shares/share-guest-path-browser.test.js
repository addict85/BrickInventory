/**
 * The whole way of a guest in real Chrome, without the owner's session: the link from the mail, the
 * code, then data, design and images that really show (naturalWidth > 0, not hidden by the lazy fade),
 * the set image as well as the placeholder. A second visit runs from the filled cache with the
 * conditional headers Chrome sends; the images then come as 304 and must still show. On a phone, with
 * a browser language the page does not know (fr), arriving from a foreign site, under the Werkbank theme.
 *
 * Counter-checks (measured 13.12.2026, A and B again 15.12.2026 on the owner's views, each alone, then
 * reverted):
 *   A  (15.12.2026) in src/shares/views/views.ts guestSet() without image_local → red: “the guest sees data,
 *      design and the images” and the later subtests (the placeholder instead of the set's image); the
 *      earlier check, actions.js without watchImages(), no longer turns red on the owner's tiles
 *   B  in views/share.html without <template id="theme-styles"> → red: “on a phone from a foreign
 *      site, the theme's stylesheet applies” (data-theme set, the pegboard missing)
 *   C  in src/images/http/imageDelivery.ts Cache-Control `no-store` instead of `private, max-age=0`
 *      → red: “the second visit revalidates: images as 304, still shown” (no 304: the test then does
 *      not walk the 304 path)
 *   D  in src/shares/http/guestGuard.ts loginOrGuest() always the login steps → red: “the guest sees
 *      data, design and the images” (401, the set shows the placeholder)
 *   E  in startup/app.ts without `Cache-Control: no-store` for /api → red: “the second visit
 *      revalidates: images as 304, still shown” (API answers cacheable)
 *   F  loadLang() in public/i18n.js back to '/locales/' + lang + '.js?v=' + window.__APP_VERSION (never set)
 *      → red: “the second language comes with its file stamp” (en.js?v= without a stamp, cached for days)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { catalogSet, holdsSet } = require('../helpers/inventory');

const ROOT = path.join(__dirname, '..', '..');
/** @param {string} s */
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const CODE = '13572468';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

test('the guest way in the browser', { concurrency: 1, timeout: 300_000 }, async t => {
  const nr = `f2g-${process.pid}-1`;
  const dir = path.join(ROOT, 'data', 'images', 'sets');
  t.after(() => {
    for (const f of [`${nr}.jpg`, `${nr}_thumb.jpg`]) fs.rmSync(path.join(dir, f), { force: true });
  });
  const req = require('../helpers/sources').buildAndRequire();
  const sharp = require(path.join(ROOT, 'node_modules', 'sharp'));
  let owner = 0;
  const app = await startApp(t, {
    name: `f2g_${process.pid}`,
    holding: async (db, uid) => {
      owner = uid;
      fs.mkdirSync(dir, { recursive: true });
      await sharp({ create: { width: 40, height: 30, channels: 3, background: '#c00000' } })
        .jpeg()
        .toFile(path.join(dir, `${nr}.jpg`));
      // With the preview in place the second visit asks for an unchanged file.
      assert.ok(await req('src/images/thumbs.js').previewFrom(`/images/sets/${nr}.jpg`), 'preview');
      await catalogSet(db, nr, {
        name: 'Mit Bild',
        year: 2020,
        theme: 'Probe',
        pieces: 50,
        image_local: `/images/sets/${nr}.jpg`,
      });
      await holdsSet(db, uid, nr, 1);
      await catalogSet(db, '75011-1', { name: 'Ohne Bild', year: 2021, theme: 'Probe', pieces: 5 });
      await holdsSet(db, uid, '75011-1', 1);
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle, port, db } = app;
  const origin = `http://127.0.0.1:${port}`;

  /** Status as the browser saw it (304 included) and the request headers it sent, per path. */
  /** @type {{ id: string, sent: Record<string, string>, status: number, headers: Record<string, string> }[]} */
  const seen = [];
  const urls = new Map();
  b.listener.push(d => {
    if (d.method === 'Network.requestWillBeSent') urls.set(d.params.requestId, d.params.request.url);
    if (d.method === 'Network.requestWillBeSentExtraInfo')
      seen.push({ id: d.params.requestId, sent: d.params.headers, status: 0, headers: {} });
    if (d.method === 'Network.responseReceivedExtraInfo') {
      const s = [...seen].reverse().find(x => x.id === d.params.requestId);
      if (s) Object.assign(s, { status: d.params.statusCode, headers: d.params.headers });
    }
  });
  /** @param {{ id: string }} s */
  const pathOf = s => (urls.get(s.id) ?? '').replace(origin, '');
  const lower = (/** @type {Record<string, string>} */ h) =>
    Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));

  /** A guest has neither the owner's session nor anything stored from earlier. */
  const freshBrowser = async () => {
    await b.tab('Page.navigate', { url: 'about:blank' });
    await until(`location.href === 'about:blank'`, 'blank page');
    await b.tab('Network.clearBrowserCookies');
    await b.tab('Network.clearBrowserCache');
    await b.tab('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
  };
  const newShare = async () => {
    const token = crypto.randomBytes(32).toString('base64url');
    const { id } = await db.get(
      `INSERT INTO shares (user_id, email, invitee_name, owner_name, views, token_hash)
       VALUES ($1, 'gast@example.org', 'Oma', 'Lukas', ARRAY['sets', 'wanted'], $2) RETURNING id`,
      [owner, sha(token)],
    );
    return { token, id };
  };
  /** @param {string} id */
  const visible = id => `!!document.getElementById('${id}') && !document.getElementById('${id}').closest('[hidden]')`;
  /** Code request and confirmation as the guest does it; the mailed code is replaced by a known one.
   * @param {string} id
   */
  const confirm = async id => {
    await until(visible('share-request'), 'landing');
    await b.evaluate(`document.getElementById('share-request').click(); true`);
    await until(visible('share-code'), 'code field');
    await db.run('UPDATE share_codes SET code_hash = $2 WHERE share_id = $1', [id, sha(`${id}:${CODE}`)]);
    await b.evaluate(`document.getElementById('share-code').value = '${CODE}';
      document.getElementById('share-confirm').click(); true`);
    await until(`document.querySelectorAll('#gallery .sc').length === 2`, 'set tiles');
  };
  const pictures = async () => {
    await until(`[...document.querySelectorAll('#gallery .sc img')].every(i => i.complete)`, 'images complete');
    await settle();
    return b.evaluate(`[...document.querySelectorAll('#gallery .sc img')].map(i => ({
      src: i.getAttribute('src'), width: i.naturalWidth, opacity: getComputedStyle(i).opacity,
      height: Math.round(i.getBoundingClientRect().height) }))`);
  };
  /** @param {{ src: string, width: number, opacity: string, height: number }[]} list @param {string} when */
  const assertShown = (list, when) => {
    assert.equal(list.length, 2, when);
    for (const p of list) {
      assert.ok(p.width > 0, `${when}: not loaded ${JSON.stringify(p)}`);
      // The app shows the placeholder slightly faded (.image-ph); a lazy image without .loaded stays at 0.
      assert.ok(Number(p.opacity) >= 0.8, `${when}: invisible ${JSON.stringify(p)}`);
      assert.ok(p.height > 50, `${when}: no height ${JSON.stringify(p)}`);
    }
    assert.deepEqual(list.map((/** @type {{ src: unknown }} */ p) => p.src).sort(), [
      '/assets/set-placeholder.svg',
      `/images/sets/${nr}_thumb.jpg`,
    ]);
  };
  const exceptions = () => b.eventList.filter(e => e.method === 'Runtime.exceptionThrown').length;

  await t.test('the guest sees data, design and the images', async () => {
    await freshBrowser();
    const before = exceptions();
    const { token, id } = await newShare();
    await b.tab('Page.navigate', { url: `${origin}/share#t=${token}` });
    await confirm(id);
    const text = await b.evaluate(`document.getElementById('gallery').innerText`);
    assert.match(text, new RegExp(`${nr}[\\s\\S]*Mit Bild`));
    assert.match(text, /75011-1[\s\S]*Ohne Bild/);
    // The app's grid and tile (styles.css), not a bare list.
    assert.deepEqual(
      await b.evaluate(`(() => { const c = getComputedStyle(document.querySelector('#gallery .sc'));
        return [getComputedStyle(document.querySelector('#gallery .sgrid')).display, c.flexDirection]; })()`),
      ['grid', 'column'],
    );
    assertShown(await pictures(), 'first visit');
    assert.equal(exceptions(), before, 'exceptions on the page');
  });

  await t.test('the second visit revalidates: images as 304, still shown', async () => {
    await b.tab('Page.navigate', { url: 'about:blank' });
    await until(`location.href === 'about:blank'`, 'blank page');
    seen.length = 0;
    await b.tab('Page.navigate', { url: `${origin}/share` });
    await until(`document.querySelectorAll('#gallery .sc').length === 2`, 'set tiles from the cookie');
    assertShown(await pictures(), 'second visit');
    // The tile's preview as the browser picks it from the srcset (a WebP variant), or the JPEG fallback.
    const preview = new RegExp(`^/images/sets/${nr}_thumb(-400)?\\.(webp|jpg)$`);
    const image =
      seen.find(s => preview.test(pathOf(s)) && s.status === 304) ?? seen.find(s => preview.test(pathOf(s)));
    assert.ok(image, `image requested again: ${seen.map(pathOf).join(', ')}`);
    assert.ok(lower(image.sent)['if-none-match'] || lower(image.sent)['if-modified-since'], 'conditional request');
    assert.equal(image.status, 304);
    const api = seen.filter(s => pathOf(s).startsWith('/api/v2/share/'));
    assert.ok(api.length >= 2, 'info and sets');
    for (const s of api) {
      assert.equal(s.status, 200, `${pathOf(s)}: ${s.status}`);
      assert.equal(lower(s.headers)['cache-control'], 'no-store', pathOf(s));
    }
    const page = seen.find(s => pathOf(s) === '/share');
    assert.equal(page?.status, 200, 'the page itself is never a 304');
  });

  await t.test('the second language comes with its file stamp', async () => {
    // The page itself carries de.js; Chrome's language (en) makes loadLang() fetch en.js. From
    // requestWillBeSent: a file served from the cache sends no ExtraInfo.
    await b.tab('Page.navigate', { url: 'about:blank' });
    await until(`location.href === 'about:blank'`, 'blank page');
    urls.clear();
    await b.tab('Page.navigate', { url: `${origin}/share` });
    await until(`document.documentElement.lang === 'en'`, 'English applied');
    const asked = [...urls.values()].map(u => u.replace(origin, ''));
    const en = asked.find(p => p.startsWith('/locales/en.js'));
    assert.match(en ?? '', /^\/locales\/en\.js\?v=[\w-]{16}$/, `requested: ${asked.join(', ')}`);
  });

  await t.test("on a phone from a foreign site, the theme's stylesheet applies", async () => {
    await freshBrowser();
    await db.run(`INSERT INTO global_settings (key, value) VALUES ('app_theme', 'werkbank')
                  ON CONFLICT (key) DO UPDATE SET value = 'werkbank'`);
    await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await b.tab('Emulation.setUserAgentOverride', { userAgent: IPHONE, acceptLanguage: 'es-ES' });
    try {
      await phoneFromMail();
    } finally {
      await db.run(`DELETE FROM global_settings WHERE key = 'app_theme'`);
      await b.tab('Emulation.clearDeviceMetricsOverride');
      await b.tab('Emulation.setUserAgentOverride', { userAgent: '' });
    }
  });

  async function phoneFromMail() {
    const { token, id } = await newShare();
    // The link in a webmail: a navigation from another site, so a SameSite=Strict cookie stays home.
    await b.tab('Page.navigate', {
      url: `data:text/html,<a id="l" href="${origin}/share%23t=${token}">Einladung</a>`,
    });
    await until(`!!document.getElementById('l')`, 'mail page');
    seen.length = 0;
    await b.evaluate(`document.getElementById('l').click(); true`);
    await confirm(id);
    const arrival = seen.find(s => pathOf(s) === '/share');
    assert.equal(lower(arrival?.sent ?? {})['sec-fetch-site'], 'cross-site', 'arrival from another site');
    assert.equal(await b.evaluate(`document.documentElement.dataset.theme`), 'werkbank');
    assert.match(await b.evaluate(`getComputedStyle(document.body).backgroundImage`), /radial-gradient/);
    // es is not offered: English, not keys.
    assert.equal(
      await b.evaluate(`document.getElementById('share-banner-text').textContent`),
      'Shared by Lukas – view only',
    );
    assertShown(await pictures(), 'phone');
    // Reloaded from the foreign arrival, the cookie still opens the view.
    await b.tab('Page.reload');
    await until(`document.querySelectorAll('#gallery .sc').length === 2`, 'set tiles after reload');
    assertShown(await pictures(), 'phone after reload');
  }
});
