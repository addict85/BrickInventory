/**
 * A guest scrolls the shared collection like the owner scrolls the app: a page longer than the window
 * moves with the wheel, with a scroll bar at the right edge to drag, and with a finger on a phone.
 *
 * Counter-checks (measured 13.12.2026, each alone, then reverted):
 *   A  in public/styles.css the scroll bar hidden on every page again (`html{scrollbar-width:none}`, the
 *      app draws its own) → red: “on a desktop, wheel and scroll bar move the page” (no bar to drag)
 *   B  in public/share.css `html{overflow:hidden}` → red: “on a desktop …” (wheel leaves scrollY at 0)
 *      and “on a phone, a finger moves the page” (scrollY 0 after the swipe)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startApp } = require('../helpers/app-browser');
const { catalogSet, holdsSet } = require('../helpers/inventory');

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const CODE = '24681357';
const SETS = 60;

test('the guest page scrolls', { concurrency: 1, timeout: 300_000 }, async t => {
  let owner = 0;
  const app = await startApp(t, {
    name: `f3s_${process.pid}`,
    holding: async (db, uid) => {
      owner = uid;
      for (let i = 0; i < SETS; i++) {
        const nr = `f3s${process.pid}-${i}`;
        await catalogSet(db, nr, { name: `Set ${i}`, year: 2020, theme: 'Probe', pieces: 10 });
        await holdsSet(db, uid, nr, 1);
      }
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle, sleep, port, db } = app;
  const origin = `http://127.0.0.1:${port}`;

  /** A guest without the owner's session: link, code, the set grid. */
  const asGuest = async () => {
    await b.tab('Page.navigate', { url: 'about:blank' });
    await until(`location.href === 'about:blank'`, 'blank page');
    await b.tab('Network.clearBrowserCookies');
    await b.tab('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
    const token = crypto.randomBytes(32).toString('base64url');
    const { id } = await db.get(
      `INSERT INTO shares (user_id, email, invitee_name, owner_name, views, token_hash)
       VALUES ($1, 'gast@example.org', 'Oma', 'Lukas', ARRAY['sets'], $2) RETURNING id`,
      [owner, sha(token)],
    );
    await b.tab('Page.navigate', { url: `${origin}/share#t=${token}` });
    await until(`!!document.getElementById('share-request')?.offsetParent`, 'landing');
    await b.evaluate(`document.getElementById('share-request').click(); true`);
    await until(`!!document.getElementById('share-code')?.offsetParent`, 'code field');
    await db.run('UPDATE share_codes SET code_hash = $2 WHERE share_id = $1', [id, sha(`${id}:${CODE}`)]);
    await b.evaluate(`document.getElementById('share-code').value = '${CODE}';
      document.getElementById('share-confirm').click(); true`);
    await until(`document.body.innerText.includes('Set ${SETS - 1}')`, 'all sets');
    await settle();
    const page = await b.evaluate(`({ height: document.documentElement.scrollHeight, window: innerHeight })`);
    assert.ok(page.height > page.window * 2, `page longer than the window: ${JSON.stringify(page)}`);
  };
  const scrollY = () => b.evaluate('Math.round(scrollY)');
  const top = async () => {
    await b.evaluate('scrollTo(0, 0); true');
    await until('scrollY === 0', 'back at the top');
  };

  await t.test('on a desktop, wheel and scroll bar move the page', async () => {
    // The installation of the report runs the Brick theme (blue header tile).
    await db.run(`INSERT INTO global_settings (key, value) VALUES ('app_theme', 'brick')
                  ON CONFLICT (key) DO UPDATE SET value = 'brick'`);
    await asGuest().finally(() => db.run(`DELETE FROM global_settings WHERE key = 'app_theme'`));
    assert.equal(await b.evaluate('document.documentElement.dataset.theme'), 'brick');
    await b.tab('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 600, y: 500, deltaX: 0, deltaY: 600 });
    await sleep(500);
    assert.ok((await scrollY()) > 0, 'the wheel moves the page');

    await top();
    // The browser's own bar takes room at the right edge; styles.css hides it for the app's bar.
    const bar = await b.evaluate(`(() => { const w = innerWidth - document.documentElement.clientWidth;
      return w > 4 ? { x: innerWidth - Math.ceil(w / 2), y: 40 } : null; })()`);
    assert.ok(bar, 'a visible scroll bar at the right edge');
    await b.tab('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: bar.x,
      y: bar.y,
      button: 'left',
      clickCount: 1,
    });
    for (let y = bar.y; y <= bar.y + 400; y += 40)
      await b.tab('Input.dispatchMouseEvent', { type: 'mouseMoved', x: bar.x, y, button: 'left', buttons: 1 });
    await b.tab('Input.dispatchMouseEvent', { type: 'mouseReleased', x: bar.x, y: bar.y + 400, button: 'left' });
    // The browser applies the drag on its own frame: under load later than the release returns.
    await until('scrollY > 0', 'dragging the scroll bar moves the page');
  });

  await t.test('on a phone, a finger moves the page', async () => {
    await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await b.tab('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    try {
      await asGuest();
      await top();
      await b.tab('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 700 }] });
      for (let y = 680; y >= 300; y -= 20)
        await b.tab('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y }] });
      await b.tab('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(300);
      assert.ok((await scrollY()) > 0, 'the swipe moves the page');
    } finally {
      await b.tab('Emulation.setTouchEmulationEnabled', { enabled: false });
      await b.tab('Emulation.clearDeviceMetricsOverride');
    }
  });
});
