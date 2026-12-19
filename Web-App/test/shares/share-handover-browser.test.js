/**
 * The guest page hands over to the Android app by itself: opened from the invitation on Android it
 * navigates once, without a tap, to the app's intent:// link, whose fallback carries `tried=1`; an
 * existing guest session does not stop it, so a phone that once confirmed the link in the browser still
 * reaches the app. The fallback, a reload (return from the app, tab restore), `web=1`, iPhone and desktop
 * never try; the button „In der App öffnen“ stays on the code page and in the viewer. Headless Chrome
 * cannot launch an app: it reports the attempt (Page.frameRequestedNavigation) and stays on the page,
 * which is all this test checks. Whether Chrome on a phone lets the attempt through is Chrome's rule
 * (docs/sharing.md).
 *
 * Counter-checks (A–D measured 14.12.2026, E–F 15.12.2026, each alone, then reverted):
 *   A  in public/js/share-main.js start() without `!state.tried` → red: “the fallback keeps the
 *      button and does not try again” (a second attempt: the bounce loop)
 *   B  in start() without `state.fresh &&` → red: “a reload does not try again”
 *   C  the automatic attempt with appIntent('web=1') → red: “the invitation's link hands over …”
 *      (its fallback would hide the button)
 *   D  android() as /Android|iPhone/i → red: “iPhone and desktop …”
 *   E  the attempt moved from start() back into landing() (after GET /share/info) → red: “a guest
 *      session and a fresh link hand over …” (no attempt, the viewer shows)
 *   F  in viewer() without offerApp(…) → red: the same test, “the viewer offers the app”
 *   G  (18.12.2026, not yet run) appIntent() with `?t=${token}` instead of the handoff → red: “the invitation's
 *      link hands over …” (the app link carries the token)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startApp, sleep } = require('../helpers/app-browser');

/** @param {string} s */
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const CODE = '24681357';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const DESKTOP = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

test('the guest page hands over to the app', { concurrency: 1, timeout: 300_000 }, async t => {
  let owner = 0;
  const app = await startApp(t, {
    name: `f4h_${process.pid}`,
    holding: async (_db, uid) => {
      owner = uid;
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle, port, db } = app;
  const origin = `http://127.0.0.1:${port}`;
  /** @param {string} id */
  const visible = id => `!!document.getElementById('${id}') && !document.getElementById('${id}').closest('[hidden]')`;

  /** @param {string} userAgent */
  const browser = async userAgent => {
    await b.tab('Page.navigate', { url: 'about:blank' });
    await until(`location.href === 'about:blank'`, 'blank page');
    await b.tab('Network.clearBrowserCookies');
    await b.tab('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
    await b.tab('Emulation.setUserAgentOverride', { userAgent, acceptLanguage: 'de-DE' });
  };
  const newShare = async () => {
    const token = crypto.randomBytes(32).toString('base64url');
    const { id } = await db.get(
      `INSERT INTO shares (user_id, email, invitee_name, owner_name, views, token_hash)
       VALUES ($1, 'gast@example.org', 'Oma', 'Lukas', ARRAY['sets'], $2) RETURNING id`,
      [owner, sha(token)],
    );
    return { token, id };
  };
  /** The intent:// navigations the page asked for while `step` ran, once the page shows `ready`.
   * @param {() => Promise<any>} step
   */
  const attempts = async (step, ready = 'share-request') => {
    const from = b.eventList.length;
    await step();
    await until(visible(ready), ready);
    await settle();
    await sleep(300);
    return b.eventList
      .slice(from)
      .filter(e => e.method === 'Page.frameRequestedNavigation' && e.params.url.startsWith('intent:'))
      .map(e => e.params.url);
  };
  /** @param {string} url */
  const go = url => () => b.tab('Page.navigate', { url });
  /** The button's hand-over: the handoff is made on the tap, so the link exists only once it is clicked. */
  const tap = async (/** @type {string} */ id, ready = 'share-request') => {
    const offered = await b.evaluate(`!document.getElementById('${id}').closest('[hidden]')`);
    if (!offered) return null;
    const [link] = await attempts(() => b.evaluate(`document.getElementById('${id}').click(); true`), ready);
    return link ?? null;
  };
  const button = () => tap('share-app-link');
  /** The intent link's parts: data, package and the fallback, decoded. */
  const parts = (/** @type {string} */ link) => {
    const m =
      /^intent:\/\/(.+)#Intent;scheme=brickinventory;package=([\w.]+);S\.browser_fallback_url=([^;]+);end$/.exec(link);
    assert.ok(m, link);
    return { data: m[1], pkg: m[2], fallback: decodeURIComponent(m[3]) };
  };

  await t.test("the invitation's link hands over once, its fallback carries tried=1", async () => {
    await browser(ANDROID);
    const { token } = await newShare();
    const tried = await attempts(go(`${origin}/share#t=${token}`));
    assert.equal(tried.length, 1, JSON.stringify(tried));
    const first = parts(tried[0]);
    assert.match(first.data, new RegExp(`^share/127\\.0\\.0\\.1:${port}\\?h=[A-Za-z0-9_-]{40,}$`));
    assert.ok(!first.data.includes(token), 'the app link carries no token');
    assert.deepEqual(
      { pkg: first.pkg, fallback: first.fallback },
      { pkg: 'ch.brickinventoryapp', fallback: `${origin}/share#t=${token}&tried=1` },
    );
    assert.equal(await b.evaluate('location.href'), `${origin}/share`, 'the page stays, without the token');
    assert.equal(parts(await button()).fallback, `${origin}/share#t=${token}&web=1`, 'the button stays');
  });

  await t.test('a reload does not try again', async () => {
    assert.deepEqual(await attempts(() => b.tab('Page.reload')), []);
    assert.ok(await button(), 'the button is still offered');
  });

  await t.test('the fallback keeps the button and does not try again', async () => {
    await browser(ANDROID);
    const { token } = await newShare();
    const [tried] = await attempts(go(`${origin}/share#t=${token}`));
    // What Chrome does when the app does not open: it loads the fallback in this tab (here a fragment change).
    assert.deepEqual(await attempts(go(parts(tried).fallback)), []);
    assert.equal(parts(await button()).fallback, `${origin}/share#t=${token}&web=1`);
  });

  await t.test('web=1 neither tries nor offers the app', async () => {
    await browser(ANDROID);
    const { token } = await newShare();
    assert.deepEqual(await attempts(go(`${origin}/share#t=${token}&web=1`)), []);
    assert.equal(await button(), null);
  });

  await t.test('iPhone and desktop neither try nor offer the app', async () => {
    for (const ua of [IPHONE, DESKTOP]) {
      await browser(ua);
      const { token } = await newShare();
      assert.deepEqual(await attempts(go(`${origin}/share#t=${token}`)), [], ua);
      assert.equal(await button(), null, ua);
    }
  });

  await t.test('a guest session and a fresh link hand over, the viewer offers the app', async () => {
    await browser(DESKTOP);
    const { token, id } = await newShare();
    await b.tab('Page.navigate', { url: `${origin}/share#t=${token}` });
    await until(visible('share-request'), 'landing');
    await b.evaluate(`document.getElementById('share-request').click(); true`);
    await until(visible('share-code'), 'code field');
    await db.run('UPDATE share_codes SET code_hash = $2 WHERE share_id = $1', [id, sha(`${id}:${CODE}`)]);
    await b.evaluate(`document.getElementById('share-code').value = '${CODE}';
      document.getElementById('share-confirm').click(); true`);
    await until(visible('share-viewer'), 'viewer');
    await b.tab('Emulation.setUserAgentOverride', { userAgent: ANDROID, acceptLanguage: 'de-DE' });
    await b.tab('Page.navigate', { url: 'about:blank' });
    await until(`location.href === 'about:blank'`, 'blank page');
    const tried = await attempts(go(`${origin}/share#t=${token}`), 'share-viewer');
    assert.equal(tried.length, 1, JSON.stringify(tried));
    assert.equal(parts(tried[0]).fallback, `${origin}/share#t=${token}&tried=1`);
    const link = await tap('share-viewer-app', 'share-viewer');
    assert.ok(link, 'the viewer offers the app');
    assert.equal(parts(link).fallback, `${origin}/share#t=${token}&web=1`);
    assert.deepEqual(await attempts(go(parts(tried[0]).fallback), 'share-viewer'), [], 'the fallback does not try');
  });
});
