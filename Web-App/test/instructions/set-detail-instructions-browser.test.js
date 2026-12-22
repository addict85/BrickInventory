/**
 * Instructions in the set detail, in real Chrome on the real server (@serial: Chrome): tap targets,
 * contrast, kinds as text and the new-tab hint, also on the static links into a new tab.
 *
 * Counter-checks (22.11.2026, each alone, bundle rebuilt):
 *   A  .ii-remove back to min 14 px and color var(--s400) → red: “instructions” (tap target, contrast)
 *   B  badge without its text span → red: “instructions” (kind only as colour)
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');
const { AXE_RUN, LAYOUT } = require('../helpers/layout-measurement');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
const SN = '75192-1';

/** Contrast of an element's colour against the nearest opaque background, as WCAG computes it.
 * @param {string} sel
 */
const CONTRAST = sel => `(() => {
  const e = document.querySelector(${JSON.stringify(sel)});
  const rgb = s => s.match(/[\\d.]+/g).map(Number);
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const L = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  let x = e, bg = null;
  while (x && !bg) { const c = rgb(getComputedStyle(x).backgroundColor); if ((c[3] ?? 1) > 0.99) bg = c; x = x.parentElement; }
  const [a, b] = [L(rgb(getComputedStyle(e).color)), L(bg || [255, 255, 255])].sort((p, q) => q - p);
  return (a + 0.05) / (b + 0.05); })()`;

test('instructions in the set detail', { concurrency: 1, timeout: 280_000 }, async t => {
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

  await t.test('instructions: kinds as text, tap targets, contrast, new-tab hint', async () => {
    for (const [width, height, mobileView, min] of /** @type {[number, number, boolean, number][]} */ ([
      [1280, 900, false, 24],
      [390, 844, true, 44],
    ])) {
      await b.tab('Emulation.setDeviceMetricsOverride', {
        width: width,
        height: height,
        deviceScaleFactor: 1,
        mobile: mobileView,
      });
      await openSet();
      const m = await b.evaluate(`(() => {
        const rows = [...document.querySelectorAll('#m-instr .ii')];
        const box = e => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; };
        return { kinds: rows.map(r => r.querySelector('.ii-kind')?.textContent.trim()),
          links: rows.map(r => box(r.querySelector('a'))[1]),
          route: [...document.querySelectorAll('#m-instr .ii-remove')].map(box),
          route_name: document.querySelector('#m-instr .ii-remove')?.getAttribute('aria-label'),
          outside: document.querySelector('#m-instr a[target=_blank] .new-tab .vh')?.textContent };
      })()`);
      assert.deepEqual(m.kinds, ['Extern', 'Lokal', 'Manuell'], 'kind only as colour or icon');
      assert.ok(
        m.links.every((/** @type {number} */ h) => h >= min),
        `${width} px: links ${m.links.join('/')} px high, at least ${min}`,
      );
      assert.equal(m.route.length, 1, 'only the uploaded instructions can be deleted');
      assert.ok(m.route[0][0] >= min && m.route[0][1] >= min, `${width} px: delete button ${m.route[0].join('×')}`);
      assert.equal(m.route_name, 'Anleitung löschen');
      assert.equal(m.outside, '(öffnet in neuem Tab)');
      for (const dark of [false, true]) {
        await b.evaluate(`document.documentElement.toggleAttribute('data-dark', ${dark}); true`);
        await settle();
        const k = await b.evaluate(CONTRAST('#m-instr .ii-remove'));
        assert.ok(k >= 4.5, `${width} px ${dark ? 'dark' : 'light'}: delete button ${k.toFixed(2)}:1`);
        const findings = [...(await b.evaluate(LAYOUT(mobileView))), ...(await b.evaluate(AXE_RUN))].filter(f =>
          /\.ii|m-instr|new-tab/.test(f),
        );
        assert.deepEqual(findings, [], `${width} px ${dark ? 'dark' : 'hell'}`);
      }
      await b.evaluate(`document.documentElement.removeAttribute('data-dark'); true`);
      await closed();
      await settle();
    }
    await b.tab('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    // Static links into a new tab carry the same hint.
    const staticPart = await b.evaluate(
      `[...document.querySelectorAll('a[target=_blank]')].filter(a => !a.querySelector('.new-tab .vh')?.textContent).map(a => a.href)`,
    );
    assert.deepEqual(staticPart, []);
  });
});
