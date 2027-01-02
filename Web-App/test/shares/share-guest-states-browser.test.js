/**
 * The guest page's own states in Chrome: a wrong code stands at its field, the focus follows the guest's
 * step to the next page's heading, and a server that does not answer is its own page with a retry
 * instead of the request for the link, which gives way to the viewer once the server is back.
 *
 * Counter-checks (measured 15.12.2026, A, B and E together, C and D each alone; bundle rebuilt, reverted):
 *   A  in public/js/share-main.js codeError() without aria-invalid → red: “a wrong code stands at its field”
 *   B  in public/js/share-main.js confirmCode() without focusPage('viewer') → red: “the code opens the
 *      viewer with the focus on its title” (focus on BODY)
 *   C  in public/js/share-main.js openShare() without the branch for status 0 and 5xx → red: “the server
 *      away is its own page …” (“Freigabe nicht verfügbar” with the request for the link)
 *   D  views/share.html #offline-band without data-reason-key → red: the same test (“Änderungen sind
 *      gesperrt” in the band)
 *   E  in public/js/share-main.js logout() without focusPage('ended') → red: “leaving puts the focus on
 *      the end's heading”
 *   F  (02.01.2027) page-head.js without the guest's subtitle → red: “no page speaks to the guest …”
 *   G  (02.01.2027) logout() with share.ended_title → red: “leaving puts the focus …” (“Freigabe nicht verfügbar”)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { catalogSet, holdsSet } = require('../helpers/inventory');
const { newShare, sha, CODE } = require('../helpers/guest');

test('the guest page in its own states', { concurrency: 1, timeout: 300_000 }, async t => {
  let owner = 0;
  const app = await startApp(t, {
    name: `share_states_${process.pid}`,
    holding: async (db, uid) => {
      owner = uid;
      await catalogSet(db, '75001-1', { name: 'Geteiltes Set', year: 2020, theme: 'Probe', pieces: 50 });
      await holdsSet(db, uid, '75001-1', 1);
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, db, port } = app;
  const origin = `http://127.0.0.1:${port}`;
  await b.tab('Emulation.setUserAgentOverride', { userAgent: '', acceptLanguage: 'de-DE' });
  /** @param {string} id */
  const visible = id => `!!document.getElementById('${id}') && !document.getElementById('${id}').closest('[hidden]')`;
  const open = async (fragment = '') => {
    await b.tab('Page.navigate', { url: 'about:blank' });
    await until(`location.href === 'about:blank'`, 'blank page');
    await b.tab('Page.navigate', { url: `${origin}/share${fragment}` });
  };
  /** The focused element as `tag#id.class`. */
  const focus = () =>
    b.evaluate(`(() => { const a = document.activeElement;
      return a.tagName + (a.id ? '#' + a.id : '') + (a.classList.contains('ptitle') ? '.ptitle' : '')
        + (a.closest('.tab.active') ? ' in ' + a.closest('.tab.active').id : ''); })()`);

  await b.tab('Network.clearBrowserCookies');
  const share = await newShare(db, owner);
  await open(`#t=${share.token}`);

  await t.test('a wrong code stands at its field; typing clears it', async () => {
    await until(visible('share-request'), 'landing');
    await b.evaluate(`document.getElementById('share-request').click(); true`);
    await until(visible('share-code'), 'code field');
    await b.evaluate(`document.getElementById('share-code').value = '000000';
      document.getElementById('share-confirm').click(); true`);
    await until(visible('share-error'), 'error');
    const field = await b.evaluate(`(() => { const f = document.getElementById('share-code');
      return { invalid: f.getAttribute('aria-invalid'),
        described: document.getElementById(f.getAttribute('aria-describedby'))?.textContent.trim() }; })()`);
    assert.equal(field.invalid, 'true');
    assert.ok(field.described, 'aria-describedby names the error text');
    await b.evaluate(`const f = document.getElementById('share-code'); f.value = '1';
      f.dispatchEvent(new Event('input', { bubbles: true })); true`);
    assert.equal(await b.evaluate(`document.getElementById('share-code').getAttribute('aria-invalid')`), null);
  });

  await t.test('the code opens the viewer with the focus on its title', async () => {
    await db.run('UPDATE share_codes SET code_hash = $2 WHERE share_id = $1', [share.id, sha(`${share.id}:${CODE}`)]);
    await b.evaluate(`document.getElementById('share-code').value = '${CODE}';
      document.getElementById('share-confirm').click(); true`);
    await until(`document.querySelectorAll('#gallery .sc').length === 1`, 'viewer');
    assert.equal(await focus(), 'H1.ptitle in tab-gallery');
  });

  await t.test('no page speaks to the guest as if the collection were his', async () => {
    const subs = await b.evaluate(`[...document.querySelectorAll('.ptitle-sub')].map(e => e.textContent.trim())`);
    assert.ok(subs.length >= 5, `the subtitles of the five views: ${subs.length}`);
    for (const s of subs) assert.doesNotMatch(s, /\b(du|dein\w*|dich|dir)\b/i);
  });

  await t.test('the server away is its own page and gives way to the viewer when it is back', async () => {
    await b.tab('Network.setBlockedURLs', { urls: ['*/api/*'] });
    await open();
    await until(visible('share-unreachable'), 'server away');
    assert.equal(await b.evaluate(visible('share-ended')), false, 'no request for the link');
    assert.equal(await b.evaluate(visible('share-retry')), true);
    await until(visible('offline-band'), 'offline band');
    const band = await b.evaluate(`document.getElementById('offline-band').textContent`);
    assert.match(band, /letzte geladene Stand/);
    assert.doesNotMatch(band, /Änderungen/);
    // The button tries at once.
    await b.tab('Network.setBlockedURLs', { urls: [] });
    await b.evaluate(
      `document.getElementById('share-retry').focus(); document.getElementById('share-retry').click(); true`,
    );
    await until(`document.querySelectorAll('#gallery .sc').length === 1`, 'viewer after retry');
    assert.equal(await focus(), 'H1.ptitle in tab-gallery');
    // `online` tries without the button.
    await b.tab('Network.setBlockedURLs', { urls: ['*/api/*'] });
    await open();
    await until(visible('share-unreachable'), 'server away again');
    await b.tab('Network.setBlockedURLs', { urls: [] });
    await b.evaluate(`window.dispatchEvent(new Event('online')); true`);
    await until(`document.querySelectorAll('#gallery .sc').length === 1`, 'viewer after online');
  });

  await t.test("leaving puts the focus on the end's heading", async () => {
    await b.evaluate(`document.getElementById('share-logout').click(); true`);
    await until(visible('share-ended'), 'end');
    assert.equal(await focus(), 'H1#share-ended-title');
    assert.equal(await b.evaluate(`document.getElementById('share-ended-title').textContent`), 'Ansicht beendet');
  });
});
