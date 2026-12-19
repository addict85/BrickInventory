/**
 * A guest in real Chrome opens a shared set and finds its instructions as the owner's dialog shows them:
 * the same rows and badges, the owner's own upload included, no control that changes anything, and the
 * PDF opens in the app's viewer through the guest route.
 *
 * Counter-checks (15.12.2026 on the owner's dialog, each alone, bundle rebuilt, then reverted):
 *   A  in public/js/views/gallery/set-detail.js openModal() handing showInstructions() an empty list →
 *      red: “the set dialog lists the instructions …” (no rows)
 *   B  public/js/guest-app.js without the import of generic/pdfviewer.js → red: “the PDF opens in the
 *      app's viewer” (no handler: the click leaves the viewer closed)
 *   C  in views/share.html without <template id="pdfjs-source"> → red: the same test (“PDF.js missing”
 *      instead of the pages)
 *   D  in src/shares/views/views.ts guestRoute() always …/instructions/ → red: “the set dialog lists the
 *      instructions …” (the own upload's link)
 *   E  in public/js/components/set-instructions.js the guest's rows with the remove button → red: the
 *      same test (a control that writes)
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
const CODE = '24681357';
const PDF =
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2>>endobj\n' +
  '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 400]>>endobj\n4 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 400]>>endobj\n' +
  'trailer<</Root 1 0 R>>\n%%EOF\n';

test("a guest reads the set's instructions", { concurrency: 1, timeout: 300_000 }, async t => {
  const nr = `7${process.pid % 100000}-3`;
  const file = path.join(ROOT, 'data', 'instructions', `${nr}_1.pdf`);
  t.after(() => fs.rmSync(file, { force: true }));
  let ownFile = '';
  t.after(() => ownFile && fs.rmSync(ownFile, { force: true }));
  let owner = 0;
  const app = await startApp(t, {
    name: `gin_${process.pid}`,
    holding: async (db, uid) => {
      owner = uid;
      await catalogSet(db, nr, { name: 'Mit Anleitung', year: 2022, theme: 'Probe', pieces: 20 });
      await holdsSet(db, uid, nr, 1);
      await db.run('DELETE FROM shared_instructions WHERE set_number = $1', [nr]);
      await db.run(
        `INSERT INTO shared_instructions (set_number, url, description, local_path) VALUES
           ($1, 'https://example.org/a.pdf', 'Heft 1', $2), ($1, 'https://example.org/b', 'Heft 2', NULL)`,
        [nr, `/data/instructions/${nr}_1.pdf`],
      );
      ownFile = path.join(ROOT, 'data', 'uploads', String(uid), `${nr}-eigen.pdf`);
      await db.run(
        `INSERT INTO instructions (user_id, set_number, url, description, local_path) VALUES ($1, $2, $3, 'Eigenes Heft', $3)`,
        [uid, nr, `/data/uploads/${uid}/${nr}-eigen.pdf`],
      );
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, port, db } = app;
  t.after(() => db.run('DELETE FROM shared_instructions WHERE set_number = $1', [nr]).catch(() => {}));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, PDF);
  fs.mkdirSync(path.dirname(ownFile), { recursive: true });
  fs.writeFileSync(ownFile, PDF);
  const origin = `http://127.0.0.1:${port}`;

  await b.tab('Network.clearBrowserCookies');
  const token = crypto.randomBytes(32).toString('base64url');
  const { id } = await db.get(
    `INSERT INTO shares (user_id, email, invitee_name, owner_name, views, token_hash)
     VALUES ($1, 'gast@example.org', 'Oma', 'Lukas', ARRAY['sets'], $2) RETURNING id`,
    [owner, sha(token)],
  );
  /** @param {string} sel */
  const visible = sel => `!!document.querySelector('${sel}') && !document.querySelector('${sel}').closest('[hidden]')`;
  await b.tab('Page.navigate', { url: `${origin}/share#t=${token}` });
  await until(visible('#share-request'), 'landing');
  await b.evaluate(`document.getElementById('share-request').click(); true`);
  await until(visible('#share-code'), 'code field');
  await db.run('UPDATE share_codes SET code_hash = $2 WHERE share_id = $1', [id, sha(`${id}:${CODE}`)]);
  await b.evaluate(`document.getElementById('share-code').value = '${CODE}';
    document.getElementById('share-confirm').click(); true`);
  await until(`document.querySelectorAll('#gallery .sc').length === 1`, 'set tile');

  await t.test("the set dialog lists the instructions as the owner's does, without controls", async () => {
    await b.evaluate(`document.querySelector('#gallery [data-click="openModal"]').click(); true`);
    await until(`document.querySelectorAll('#m-instr .ii').length === 3`, 'instruction rows');
    assert.ok(await b.evaluate(visible('#m-instr')), 'the section is hidden');
    const rows = await b.evaluate(`[...document.querySelectorAll('#m-instr .ii')].map(r => ({
      text: r.innerText.replace(/\\s+/g, ' ').trim(),
      href: r.querySelector('a').getAttribute('href'),
      viewer: r.querySelector('a').dataset.click ?? null }))`);
    const sorted = rows.sort((/** @type {{ text: string; }} */ a, /** @type {{ text: string; }} */ b) =>
      a.text.localeCompare(b.text),
    );
    const own = sorted.shift();
    assert.match(own.text, /^Eigenes Heft Manuell$/);
    assert.match(own.href, new RegExp(`^/api/v2/share/sets/${nr}/uploads/\\d+$`));
    assert.equal(own.viewer, 'openPdfViewerLink');
    assert.match(sorted[0].text, /^Heft 1 Lokal$/);
    assert.match(sorted[0].href, new RegExp(`^/api/v2/share/sets/${nr}/instructions/\\d+$`));
    assert.equal(sorted[0].viewer, 'openPdfViewerLink');
    assert.match(sorted[1].text, /^Heft 2.*Extern$/);
    assert.deepEqual([sorted[1].href, sorted[1].viewer], ['https://example.org/b', null]);
    assert.equal(await b.evaluate(`document.getElementById('m-instr-count').textContent`), '(3)');
    assert.equal(
      await b.evaluate(
        `document.querySelectorAll('#set-modal .ii-remove, #set-modal input, #instr-upload-form').length`,
      ),
      0,
      'a control that writes',
    );
  });

  await t.test("the PDF opens in the app's viewer", async () => {
    await b.evaluate(`[...document.querySelectorAll('#m-instr a[data-click="openPdfViewerLink"]')]
      .find(a => a.dataset.arg2 === 'Heft 1').click(); true`);
    await until(`document.getElementById('pdf-viewer-modal').classList.contains('open')`, 'viewer open', 50).catch(
      () => {},
    );
    assert.ok(await b.evaluate(`document.getElementById('pdf-viewer-modal').classList.contains('open')`), 'closed');
    await until(`document.querySelectorAll('#pdf-viewer-pages [role="img"]').length === 2`, 'two pages').catch(
      () => {},
    );
    assert.equal(
      await b.evaluate(`document.querySelectorAll('#pdf-viewer-pages [role="img"]').length`),
      2,
      await b.evaluate(`document.getElementById('pdf-viewer-loading').innerText`),
    );
    assert.equal(await b.evaluate(`document.getElementById('pdf-viewer-title').textContent`), 'Heft 1');
    assert.match(
      await b.evaluate(`document.getElementById('pdf-viewer-download').getAttribute('href')`),
      new RegExp(`^/api/v2/share/sets/${nr}/instructions/\\d+$`),
    );
  });
});
