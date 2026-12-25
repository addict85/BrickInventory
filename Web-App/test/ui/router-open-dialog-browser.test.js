/**
 * Every way away from an entry closes the dialog that belongs to it: an unknown address, an admin page the
 * account may not open, back and forward. Afterwards the window title names the page again, not the set.
 * Real app in Chrome, an account without administrator rights.
 *
 * Counter-checks (measured, patches under test-counterchecks/):
 *   A  in router.js noTarget() without closeDialogsExcept([]) for an unknown path → red:
 *      “unknown address closes the dialog” (set-modal stays open, title still names the set)
 *   B  in applyOn() the call closeDialogsExcept(dlg) removed → red: “a refused admin page closes the
 *      dialog” and “back closes the dialog”
 *   C  in dialogSwitched() the pushState on opening removed → red: “forward opens the dialog again”
 *      (no entry to go forward to)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

const CONDITION = `({ url: location.hash, view: document.querySelector('.tab.active')?.id,
  dialogs: [...document.querySelectorAll('.ovl.open')].map(o => o.id), title: document.title,
  setName: (document.getElementById('m-tit')?.textContent || '').trim() })`;

test('open dialog and the router', { concurrency: 1, timeout: 180_000 }, async t => {
  const app = await startApp(t, {
    name: `router_dialog_${process.pid}`,
    holding: async (db, uid) => {
      await patternCollection(db, uid);
      await db.run('UPDATE users SET is_admin = false WHERE id = $1', [uid]);
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await settle();
  const condition = () => b.evaluate(CONDITION);
  const openSet = async () => {
    await b.evaluate(`document.querySelector('.ntab[data-tab="gallery"]').click(); true`);
    await until(`!!document.querySelector('#gallery [data-click="openModal"]')`, 'tiles');
    await b.evaluate(`document.querySelector('#gallery [data-click="openModal"]').click(); true`);
    await until(
      `document.getElementById('set-modal').classList.contains('open') && !!document.getElementById('m-tit').textContent.trim()`,
      'set detail',
    );
    await settle();
    const open = await condition();
    assert.deepEqual(open.dialogs, ['set-modal']);
    assert.ok(open.title.includes(open.setName), `title names the set: ${open.title}`);
    return open;
  };
  /** @param {{ setName: string }} open */
  const closedAgain = async open => {
    await until(`!document.getElementById('set-modal').classList.contains('open')`, 'dialog closed', 40);
    await sleep(200);
    const now = await condition();
    assert.deepEqual(now.dialogs, []);
    assert.ok(!now.title.includes(open.setName), `title still names the set: ${now.title}`);
    return now;
  };

  await t.test('unknown address closes the dialog', async () => {
    const open = await openSet();
    await b.evaluate(`location.hash = '#/gibtsnicht'; true`);
    const now = await closedAgain(open);
    assert.equal(now.view, 'tab-gallery');
    assert.equal(now.url, '#/sammlung');
  });

  await t.test('a refused admin page closes the dialog', async () => {
    const open = await openSet();
    await b.evaluate(`location.hash = '#/einstellungen'; true`);
    const now = await closedAgain(open);
    assert.equal(now.view, 'tab-gallery');
    assert.equal(now.url, '#/sammlung');
  });

  await t.test('back closes the dialog', async () => {
    const open = await openSet();
    await b.evaluate('history.back(); true');
    const now = await closedAgain(open);
    assert.equal(now.url, '#/sammlung');
  });

  await t.test('forward opens the dialog again, back closes it', async () => {
    await b.evaluate('history.forward(); true');
    await until(`document.getElementById('set-modal').classList.contains('open')`, 'dialog after forward');
    await settle();
    const open = await condition();
    assert.match(open.url, /^#\/sammlung\/set\//);
    assert.ok(open.title.includes(open.setName), `title names the set: ${open.title}`);
    await b.evaluate('history.back(); true');
    await closedAgain(open);
  });
});
