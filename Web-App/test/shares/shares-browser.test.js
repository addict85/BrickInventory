/**
 * Read-only shares in the real Chrome (CSP, Trusted Types, views/share.html): the guest page takes the token
 * from the fragment and drops it from the address bar, asks for the mailed code, then shows only the
 * shared views under the banner and no control that changes anything; on Android it offers the app.
 * The owner's page lists the share, explains the missing mail server and revokes.
 *
 * Counter-checks (measured 12.12.2026, each alone, then reverted):
 *   A  in public/js/share-main.js readFragment() without history.replaceState → red: “the token
 *      leaves the address bar”
 *   B  (15.12.2026) in public/js/guest-app.js markShared() without the shared views' check → red: “only
 *      the shared views, no edit control” (Finanzen in the bar)
 *   C  in public/js/share-main.js appIntent() without `package=` → red: “Android offers the app”
 *   F  in public/js/share-main.js appIntent() back to `intent://<host>/share#t=…;scheme=https` → red:
 *      “Android offers the app” (data, scheme and the single #)
 *   I  (19.12.2026) appIntent() with `?t=${token}` instead of `?h=${handoff}` → red: “Android offers the app”
 *      (the data part does not match h=)
 *   D  in public/js/views/shares/shares.js loadShares() without disabling the form → red: “the owner sees why
 *      inviting waits for mail”
 *   E  (15.12.2026) in public/js/share-main.js without the subscription to `shareEnded` → red: “after
 *      revoking the guest sees the end” (the owner's error state under the list instead)
 *   G  (15.12.2026) in public/styles.css .without-border back to `margin:0` only → red: “the invitation
 *      form is laid out like the other forms” (border 2px, padding)
 *   H  (15.12.2026) in views/shares/shares.html #shares-form without `sform` → red: the same test (fields
 *      0 px apart)
 *   J  in public/styles.css .share-text with `display:inline-flex` → red: “a share reads as lines of text”
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startApp, sleep } = require('../helpers/app-browser');
const { size } = require('../helpers/browser-steps');
const { catalogSet, holdsSet } = require('../helpers/inventory');

/** @param {string} s */
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const TOKEN = crypto.randomBytes(32).toString('base64url');
const TOKEN_ANDROID = crypto.randomBytes(32).toString('base64url');
const CODE = '24681357';

test('read-only shares in the browser', { concurrency: 1, timeout: 300_000 }, async t => {
  let shareId = 0;
  const app = await startApp(t, {
    name: `freigabe_${process.pid}`,
    holding: async (db, uid) => {
      await catalogSet(db, '75001-1', { name: 'Geteiltes Set', year: 2020, theme: 'Probe', pieces: 50 });
      await holdsSet(db, uid, '75001-1', 1);
      await db.run(`INSERT INTO wanted (user_id, set_number) VALUES ($1, '75002-1')`, [uid]);
      /** @param {string} token @param {string} name */
      const insert = (token, name) =>
        db.get(
          `INSERT INTO shares (user_id, email, invitee_name, owner_name, views, token_hash)
           VALUES ($1, 'gast@example.org', $2, 'Lukas', ARRAY['sets', 'wanted'], $3) RETURNING id`,
          [uid, name, sha(token)],
        );
      shareId = (await insert(TOKEN, 'Oma')).id;
      await insert(TOKEN_ANDROID, 'Onkel');
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle, port, db } = app;
  /** A real load each time: from the same page only the fragment would change.
   * @param {string} url
   */
  const go = async url => {
    await b.tab('Page.navigate', { url: 'about:blank' });
    await until(`location.href === 'about:blank'`, 'blank page');
    await b.tab('Page.navigate', { url: `http://127.0.0.1:${port}${url}` });
  };
  /** @param {string} id */
  const visible = id =>
    `!!document.getElementById(${JSON.stringify(id)}) && !document.getElementById(${JSON.stringify(id)}).closest('[hidden]')`;

  await t.test('the invitation form is laid out like the other forms', async () => {
    await b.evaluate(`location.hash = '#/freigaben'; true`);
    // This server has no mail, so the page hides the form; its layout is measured all the same.
    await until(visible('shares-mail-missing'), 'the answer about the mail');
    await b.evaluate(`document.getElementById('shares-form').hidden = false; true`);
    const form = await b.evaluate(`(() => {
      const f = document.getElementById('shares-form');
      const s = getComputedStyle(f);
      const fields = [...f.querySelectorAll(':scope > .fg')].map(g => g.getBoundingClientRect());
      const gaps = fields.slice(1).map((r, i) => Math.round(r.top - fields[i].bottom));
      return { border: s.borderTopWidth, padding: s.paddingTop, gaps, legend: getComputedStyle(f.querySelector('legend')).fontWeight };
    })()`);
    assert.equal(form.border, '0px');
    assert.equal(form.padding, '0px');
    assert.ok(
      form.gaps.length >= 4 && form.gaps.every((/** @type {number} */ g) => g >= 13),
      `gaps between the fields: ${form.gaps}`,
    );
    assert.equal(form.legend, '600');
  });

  await t.test('a share reads as lines of text', async () => {
    await b.evaluate(`location.hash = '#/freigaben'; true`);
    await until(`document.querySelectorAll('#shares-list li').length === 2`, 'share list');
    for (const width of [1280, 390]) {
      await size(b, width, width < 600);
      await settle();
      const m = await b.evaluate(`(() => { const li = document.querySelector('#shares-list li');
        const name = li.querySelector('strong'), text = li.firstElementChild.getBoundingClientRect();
        const lines = [...li.firstElementChild.children].map(e => e.getBoundingClientRect());
        return { name: name.getClientRects().length, lines: lines.length,
          stacked: lines.every((r, i) => !i || r.top >= lines[i - 1].bottom - 1),
          wide: lines.every(r => r.width >= text.width - 1), sideways: document.documentElement.scrollWidth > innerWidth }; })()`);
      assert.deepEqual(m, { name: 1, lines: 3, stacked: true, wide: true, sideways: false }, `at ${width}`);
    }
    await size(b, 1280, false);
    await settle();
  });

  await t.test('the owner sees why inviting waits for mail, the share in the list, and revokes', async () => {
    await b.evaluate(`location.hash = '#/freigaben'; true`);
    await until(`document.querySelectorAll('#shares-list li').length === 2`, 'share list');
    assert.equal(await b.evaluate(visible('shares-mail-missing')), true);
    assert.equal(await b.evaluate(`document.getElementById('shares-form').disabled`), true);
    const text = await b.evaluate(`document.getElementById('shares-list').innerText`);
    assert.match(text, /Oma\s*· gast@example\.org/);
    assert.match(text, /Sets, Merkliste/);
    assert.match(text, /aktiv/);
    // Revoke the second share through the dialog; the first stays for the guest.
    await b.evaluate(`[...document.querySelectorAll('#shares-list li')].find(li => li.innerText.includes('Onkel'))
      .querySelector('[data-click="revokeShare"]').click(); true`);
    await until(`document.getElementById('confirm-modal').classList.contains('open')`, 'confirm dialog');
    await b.evaluate(`document.getElementById('cd-confirm').click(); true`);
    await until(
      `document.querySelectorAll('#shares-list li').length === 1 &&
        !document.getElementById('shares-list').innerText.includes('Onkel')`,
      'the revoked share gone from the list',
    );
  });

  await t.test('Android offers the app with the share link, the browser stays as the fallback', async () => {
    await db.run(`UPDATE shares SET revoked_at = NULL WHERE token_hash = $1`, [sha(TOKEN_ANDROID)]);
    await b.tab('Emulation.setUserAgentOverride', {
      userAgent:
        'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36',
    });
    try {
      await go(`/share#t=${TOKEN_ANDROID}&fp=YWJj%2B%2Fw%3D`);
      await until(visible('share-app'), 'app hand-over');
      // The link is made on the tap (a handoff, not the token); headless Chrome only reports the attempt.
      const from = b.eventList.length;
      await b.evaluate(`document.getElementById('share-app-link').click(); true`);
      const requested = () =>
        b.eventList
          .slice(from)
          .filter(e => e.method === 'Page.frameRequestedNavigation' && e.params.url.startsWith('intent:'))
          .map(e => e.params.url);
      for (let i = 0; i < 50 && !requested().length; i++) await sleep(100);
      const [href] = requested();
      assert.ok(href, 'the tap hands over to the app');
      const [data, intent] = href.split('#Intent;');
      assert.match(
        data,
        new RegExp(`^intent://share/127\\.0\\.0\\.1:${port}\\?h=[A-Za-z0-9_%-]{40,}&fp=YWJj%2B%2Fw%3D$`),
      );
      assert.ok(!data.includes(TOKEN_ANDROID), 'the app link carries no token');
      const fields = Object.fromEntries(
        intent
          .replace(/;end$/, '')
          .split(';')
          .map((/** @type {string} */ x) => x.split(/=(.*)/s).slice(0, 2)),
      );
      assert.equal(fields.scheme, 'brickinventory', 'an https intent would need a filter for every host');
      assert.equal(fields.package, 'ch.brickinventoryapp');
      assert.equal(
        decodeURIComponent(fields['S.browser_fallback_url']),
        `http://127.0.0.1:${port}/share#t=${TOKEN_ANDROID}&fp=YWJj%2B%2Fw%3D&web=1`,
      );
      assert.equal(
        href.split('#').length,
        2,
        'one # only: Intent.parseUri takes the last one as the start of the extras',
      );
      await go(`/share#t=${TOKEN_ANDROID}&web=1`);
      await until(visible('share-request'), 'landing after the fallback');
      assert.equal(await b.evaluate(visible('share-app')), false, 'the fallback offers the app again');
    } finally {
      await b.tab('Emulation.setUserAgentOverride', { userAgent: '' });
    }
  });

  await t.test('the token leaves the address bar; the code opens the shared views', async () => {
    await go(`/share#t=${TOKEN}`);
    await until(visible('share-request'), 'landing');
    assert.equal(await b.evaluate('location.href'), `http://127.0.0.1:${port}/share`);
    assert.equal(await b.evaluate(visible('share-app')), false, 'no app hand-over off Android');
    await b.evaluate(`document.getElementById('share-request').click(); true`);
    await until(visible('share-code'), 'code field');
    await db.run('UPDATE share_codes SET code_hash = $2 WHERE share_id = $1', [shareId, sha(`${shareId}:${CODE}`)]);
    await b.evaluate(`document.getElementById('share-code').value = '0000 0000';
      document.getElementById('share-confirm').click(); true`);
    await until(`document.getElementById('share-error').innerText.includes('Code stimmt nicht')`, 'wrong code');
    await b.evaluate(`document.getElementById('share-code').value = ${JSON.stringify(CODE)};
      document.getElementById('share-confirm').click(); true`);
    await until(visible('share-viewer'), 'viewer');
    await until(`document.querySelector('#gallery .sc')`, 'set tiles');
  });

  await t.test('only the shared views, no edit control', async () => {
    await settle();
    assert.equal(
      await b.evaluate(`document.getElementById('share-banner-text').textContent`),
      'Geteilt von Lukas — nur ansehen',
    );
    const bar = `[...document.querySelectorAll('nav .ntab')].filter(x => x.checkVisibility())`;
    assert.deepEqual(await b.evaluate(`${bar}.map(x => x.textContent.trim())`), ['Sammlung', 'Merkliste']);
    assert.match(await b.evaluate(`document.getElementById('gallery').innerText`), /75001-1[\s\S]*Geteiltes Set/);
    // The only fields search, filter and language (share-guest-readonly-browser checks every control).
    const fields = await b.evaluate(`[...document.querySelectorAll('input, textarea, select, [contenteditable]')]
      .filter(e => e.checkVisibility()).map(e => e.id)`);
    assert.deepEqual(fields.sort(), ['gs', 'gsort', 'gtheme', 'share-lang']);
    await b.evaluate(`${bar}[1].click(); true`);
    await until(`document.getElementById('mk-list').innerText.includes('75002-1')`, 'wanted list');
  });

  await t.test('after revoking the guest sees the end', async () => {
    await db.run('UPDATE shares SET revoked_at = now() WHERE id = $1', [shareId]);
    await db.run('DELETE FROM share_sessions WHERE share_id = $1', [shareId]);
    await b.evaluate(`document.querySelector('nav .ntab[data-tab="gallery"]').click(); true`);
    await until(visible('share-ended'), 'end page');
    assert.match(await b.evaluate(`document.getElementById('share-ended-text').textContent`), /Bitte öffne|widerrufen/);
  });
});
