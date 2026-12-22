/**
 * The themes noppe, hochglanz and werkbank style the dialog panel (.modal), in real Chrome on the
 * real server (@serial: Chrome).
 *
 * Counter-checks (22.11.2026, each alone, bundle rebuilt):
 *   A  noppe.css back to .modal-content → red: “themes style the dialogs” (noppe border)
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
const SN = '75192-1';

test('themes and dialogs', { concurrency: 1, timeout: 280_000 }, async t => {
  const NAME = `uxw1_${process.pid}`;
  const EXTERNAL = `https://example.org/anleitung-${process.pid}.pdf`;
  const LOCAL = `/anleitungen/geteilt-${process.pid}.pdf`;
  const app = await startApp(t, {
    name: NAME,
    allDesigns: true,
    holding: async (db, uid) => {
      await patternCollection(db, uid);
      // One instruction of each kind: imported from outside, imported and stored, uploaded by hand.
      // Shared rows outlive the account; those of an earlier run would add to the three.
      await db.run(`DELETE FROM shared_instructions WHERE url LIKE 'https://example.org/anleitung-%'`);
      await db.run(`INSERT INTO shared_instructions (set_number, url, description) VALUES ($1, $2, 'Buch 1')`, [
        SN,
        EXTERNAL,
      ]);
      await db.run(
        `INSERT INTO shared_instructions (set_number, url, description, local_path) VALUES ($1, $2, 'Buch 2', $3)`,
        [SN, `${EXTERNAL}?2`, LOCAL],
      );
      await db.run(
        `INSERT INTO instructions (user_id, set_number, url, description, local_path) VALUES ($1, $2, $3, 'Eigene', $3)`,
        [uid, SN, `/anleitungen/eigen-${process.pid}.pdf`],
      );
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  // Without a Rebrickable key the setup wizard opens after startup (if it does, within two seconds).
  await until(`!!document.querySelector('#setup-modal.open')`, 'Setup', 20).catch(() => {});
  await b.evaluate(klick('#setup-modal.open [data-click="setupLater"]'));
  await settle();
  const closed = () =>
    b.evaluate(`(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      document.querySelectorAll('.ovl.open').forEach(o => o.querySelector('[data-dialog-close]')?.click());
      document.querySelectorAll('#toasts .toast').forEach(x => x.remove()); return true; })()`);
  const openSet = async () => {
    await b.evaluate(klick(`#gallery .sc[data-arg="${SN}"]`));
    await until(`document.querySelectorAll('#m-instr .ii').length === 3`, 'drei Anleitungen im Set-Detail');
    await settle();
  };

  await t.test('themes style the dialogs', async () => {
    await openSet();
    // Per theme: rules of its own stylesheet that hit the open dialog panel (before: none, the class did not exist).
    const hits = await b.evaluate(`(() => { const m = document.querySelector('#set-modal .modal'); const r = {};
      const rules = l => [...l].flatMap(x => x.cssRules ? [...(x.selectorText ? [x] : []), ...rules(x.cssRules)] : []);
      for (const d of ['noppe', 'hochglanz', 'werkbank']) { document.documentElement.setAttribute('data-theme', d);
        const blatt = [...document.styleSheets].find(s => (s.href || '').includes('/themes/' + d + '.css'));
        r[d] = rules(blatt.cssRules).filter(x => { try { return m.matches(x.selectorText); } catch { return false; } }).length; }
      const s = {}; for (const d of ['classic', 'noppe', 'hochglanz']) { document.documentElement.setAttribute('data-theme', d);
        const c = getComputedStyle(m); s[d] = { rand: c.borderTopWidth, ecke: c.borderTopLeftRadius }; }
      document.documentElement.setAttribute('data-theme', 'classic'); return { r, s }; })()`);
    assert.ok(
      Object.values(hits.r).every(n => n > 0),
      `design rules for the dialog: ${JSON.stringify(hits)}`,
    );
    assert.notEqual(hits.s.noppe.rand, hits.s.classic.rand, '„noppe“: dialog without ink border');
    assert.equal(hits.s.hochglanz.ecke, '20px', '„hochglanz“: dialog without rounded lacquer corners');
    await closed();
  });
});
