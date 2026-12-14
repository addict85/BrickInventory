/**
 * A guest in real Chrome opens a shared set and finds its instructions as the owner's dialog shows them:
 * the same rows and badges, no control that changes anything, and the PDF opens in the app's viewer
 * through the guest route.
 *
 * Counter-checks (seen red on 14.12.2026, each alone, bundle rebuilt, then reverted):
 *   A  in public/js/views/guest/guest-dialogs.js openModal() without instructions(d.instructions, sn) →
 *      red: “the set dialog lists the instructions …” (the section stays hidden)
 *   B  guest-dialogs.js without the import of generic/pdfviewer.js → red: “the PDF opens in the app's
 *      viewer” (no handler: the click leaves the viewer closed)
 *   C  in public/share.html without <template id="pdfjs-source"> → red: the same test (“PDF.js missing”
 *      instead of the pages)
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
  const origin = `http://127.0.0.1:${port}`;

  await b.tab('Network.clearBrowserCookies');
  const token = crypto.randomBytes(32).toString('base64url');
  const { id } = await db.get(
    `INSERT INTO shares (user_id, email, invitee_name, owner_name, views, token_hash)
     VALUES ($1, 'gast@example.org', 'Oma', 'Lukas', ARRAY['sets'], $2) RETURNING id`,
    [owner, sha(token)],
  );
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
    await until(`document.querySelectorAll('#m-instr .ii').length === 2`, 'instruction rows');
    assert.ok(await b.evaluate(visible('#m-instr')), 'the section is hidden');
    const rows = await b.evaluate(`[...document.querySelectorAll('#m-instr .ii')].map(r => ({
      text: r.innerText.replace(/\\s+/g, ' ').trim(),
      href: r.querySelector('a').getAttribute('href'),
      viewer: r.querySelector('a').dataset.click ?? null }))`);
    const sorted = rows.sort((a, b) => a.text.localeCompare(b.text));
    assert.match(sorted[0].text, /^Heft 1 Lokal$/);
    assert.match(sorted[0].href, new RegExp(`^/api/v2/share/sets/${nr}/instructions/\\d+$`));
    assert.equal(sorted[0].viewer, 'openPdfViewerLink');
    assert.match(sorted[1].text, /^Heft 2.*Extern$/);
    assert.deepEqual([sorted[1].href, sorted[1].viewer], ['https://example.org/b', null]);
    assert.equal(await b.evaluate(`document.getElementById('m-instr-count').textContent`), '(2)');
    assert.equal(
      await b.evaluate(
        `document.querySelectorAll('#set-modal .ii-remove, #set-modal input, #instr-upload-form').length`,
      ),
      0,
      'a control that writes',
    );
  });

  await t.test("the PDF opens in the app's viewer", async () => {
    await b.evaluate(`document.querySelector('#m-instr a[data-click="openPdfViewerLink"]').click(); true`);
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
