/**
 * A share's guest in the browser tests: a share of the owner's, the link from the invitation and the
 * mailed code (replaced by a known one), in a browser without the owner's session.
 */
const crypto = require('node:crypto');

/** @param {string} s */
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const CODE = '24681357';

/** A share row; the token is what the invitation's link carries.
 * @param {import('./db').TestDb} db
 * @param {number} owner
 */
async function newShare(db, owner, { views = ['sets'], prices = false } = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  const { id } = await db.get(
    `INSERT INTO shares (user_id, email, invitee_name, owner_name, views, show_purchase_prices, token_hash)
     VALUES ($1, 'gast@example.org', 'Oma', 'Lukas', $2, $3, $4) RETURNING id`,
    [owner, views, prices, sha(token)],
  );
  return { token, id };
}

/**
 * Opens a new share as its guest until the viewer shows; `ready` is the page's condition for that.
 * @param {any} app what startApp() returned
 * @param {number} owner
 * @param {{ views?: string[], prices?: boolean, ready?: string, fresh?: boolean }} [o]
 */
async function asGuest(app, owner, { views = ['sets'], prices = false, ready = 'true', fresh = true } = {}) {
  const { b, until, db, port } = app;
  const origin = `http://127.0.0.1:${port}`;
  if (fresh) {
    await b.tab('Page.navigate', { url: 'about:blank' });
    await until(`location.href === 'about:blank'`, 'blank page');
    await b.tab('Network.clearBrowserCookies');
    await b.tab('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
  }
  const share = await newShare(db, owner, { views, prices });
  await b.tab('Page.navigate', { url: `${origin}/share#t=${share.token}` });
  await confirmCode(app, share.id, ready);
  return share;
}

/** On the landing: request the code, set a known one, confirm, wait for `ready`.
 * @param {import('./app-browser').App} app
 * @param {string} id
 */
async function confirmCode(app, id, ready = 'true') {
  const { b, until, db } = app;
  /** @param {string} el */
  const visible = el => `!!document.getElementById('${el}') && !document.getElementById('${el}').closest('[hidden]')`;
  await until(visible('share-request'), 'landing');
  await b.evaluate(`document.getElementById('share-request').click(); true`);
  await until(visible('share-code'), 'code field');
  await db.run('UPDATE share_codes SET code_hash = $2 WHERE share_id = $1', [id, sha(`${id}:${CODE}`)]);
  await b.evaluate(`document.getElementById('share-code').value = '${CODE}';
    document.getElementById('share-confirm').click(); true`);
  await until(visible('share-viewer'), 'viewer');
  await until(ready, 'the shared view');
}

module.exports = { sha, CODE, newShare, asGuest, confirmCode };
