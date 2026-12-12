/**
 * Read-only shares in the real Chrome (CSP, Trusted Types, share.html): the guest page takes the token
 * from the fragment and drops it from the address bar, asks for the mailed code, then shows only the
 * shared views under the banner and no control that changes anything; on Android it offers the app.
 * The owner's page lists the share, explains the missing mail server and revokes.
 *
 * Counter-checks (measured 12.12.2026, each alone, then reverted):
 *   A  in public/js/share-main.js readFragment() without history.replaceState → red: “the token
 *      leaves the address bar”
 *   B  in public/js/share-main.js viewer() with all VIEWS instead of the shared ones → red: “only the
 *      shared views, no edit control” (five tabs)
 *   C  in public/js/share-main.js appIntent() without `package=` → red: “Android offers the app”
 *   F  in public/js/share-main.js appIntent() back to `intent://<host>/share#t=…;scheme=https` → red:
 *      “Android offers the app” (data, scheme and the single #)
 *   D  in public/js/views/shares/shares.js loadShares() without disabling the form → red: “the owner sees why
 *      inviting waits for mail”
 *   E  in public/js/share-main.js load() without the branch for 401/410 → red: “after revoking the
 *      guest sees the end” (an error line in the list instead)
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
  /** A real load each time: from the same page only the fragment would change. */
  const go = async url => {
    await b.tab('Page.navigate', { url: 'about:blank' });
    await until(`location.href === 'about:blank'`, 'blank page');
    await b.tab('Page.navigate', { url: `http://127.0.0.1:${port}${url}` });
  };
  const visible = id =>
    `!!document.getElementById(${JSON.stringify(id)}) && !document.getElementById(${JSON.stringify(id)}).closest('[hidden]')`;

  await t.test('the owner sees why inviting waits for mail, the share in the list, and revokes', async () => {
    await b.evaluate(`location.hash = '#/freigaben'; true`);
    await until(`document.querySelectorAll('#shares-list li').length === 2`, 'share list');
    assert.equal(await b.evaluate(visible('shares-mail-missing')), true);
    assert.equal(await b.evaluate(`document.getElementById('shares-form').disabled`), true);
    const text = await b.evaluate(`document.getElementById('shares-list').innerText`);
    assert.match(text, /Oma\s*· gast@example\.org/);
    assert.match(text, /Sets, Wunschliste/);
    assert.match(text, /aktiv/);
    // Revoke the second share through the dialog; the first stays for the guest.
    await b.evaluate(`[...document.querySelectorAll('#shares-list li')].find(li => li.innerText.includes('Onkel'))
      .querySelector('[data-click="revokeShare"]').click(); true`);
    await until(`document.getElementById('confirm-modal').classList.contains('open')`, 'confirm dialog');
    await b.evaluate(`document.getElementById('cd-confirm').click(); true`);
    await until(
      `[...document.querySelectorAll('#shares-list li')].find(li => li.innerText.includes('Onkel'))?.innerText.includes('widerrufen')`,
      'revoked in the list',
    );
  });

  await t.test('Android offers the app with the share link, the browser stays as the fallback', async () => {
    await db.run(`UPDATE shares SET revoked_at = NULL WHERE token_hash = $1`, [sha(TOKEN_ANDROID)]);
    await b.tab('Emulation.setUserAgentOverride', {
      userAgent:
        'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36',
    });
    await go(`/share#t=${TOKEN_ANDROID}&fp=YWJj%2B%2Fw%3D`);
    await until(visible('share-app'), 'app hand-over');
    const href = await b.evaluate(`document.getElementById('share-app-link').getAttribute('href')`);
    const [data, intent] = href.split('#Intent;');
    assert.equal(data, `intent://share/127.0.0.1:${port}?t=${TOKEN_ANDROID}&fp=YWJj%2B%2Fw%3D`);
    const fields = Object.fromEntries(
      intent
        .replace(/;end$/, '')
        .split(';')
        .map(x => x.split(/=(.*)/s).slice(0, 2)),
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
    await b.tab('Emulation.setUserAgentOverride', { userAgent: '' });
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
    await until(`document.querySelector('#share-content .share-card')`, 'set cards');
  });

  await t.test('only the shared views, no edit control', async () => {
    await settle();
    assert.equal(
      await b.evaluate(`document.getElementById('share-banner-text').textContent`),
      'Geteilt von Lukas – nur ansehen',
    );
    assert.deepEqual(await b.evaluate(`[...document.querySelectorAll('.share-tab')].map(x => x.textContent)`), [
      'Sets',
      'Wunschliste',
    ]);
    assert.match(await b.evaluate(`document.getElementById('share-content').innerText`), /75001-1[\s\S]*Geteiltes Set/);
    // The only inputs are search and language; the only buttons switch tabs, page, or end the view.
    const controls =
      await b.evaluate(`[...document.querySelectorAll('input, textarea, select, button, [contenteditable], [data-click]')]
      .filter(e => !e.closest('[hidden]')).map(e => e.id || e.className)`);
    assert.deepEqual(controls.sort(), ['share-lang', 'share-logout', 'share-search', 'share-tab', 'share-tab'].sort());
    await b.evaluate(`document.querySelectorAll('.share-tab')[1].click(); true`);
    await until(`document.getElementById('share-content').innerText.includes('75002-1')`, 'wanted list');
  });

  await t.test('after revoking the guest sees the end', async () => {
    await db.run('UPDATE shares SET revoked_at = now() WHERE id = $1', [shareId]);
    await db.run('DELETE FROM share_sessions WHERE share_id = $1', [shareId]);
    await b.evaluate(`document.querySelectorAll('.share-tab')[0].click(); true`);
    await until(visible('share-ended'), 'end page');
    assert.match(await b.evaluate(`document.getElementById('share-ended-text').textContent`), /Bitte öffne|widerrufen/);
  });
});
