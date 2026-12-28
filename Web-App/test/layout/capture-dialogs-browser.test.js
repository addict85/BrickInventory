/**
 * The capture dialogs in real Chrome at 1440, 390 and 320 px: cancel and add stand side by side below all
 * fields, no text of a field is cut off, and a set suggestion on the phone keeps its name on readable lines.
 *
 * Counter-checks (each alone):
 *   A  `.capture-footer` of views/parts/add-part.html back to two `.fg` cells → red: “capture dialogs: …” (the part cases)
 *   B  `.suggest-anchor` taken out of the full-width rule in mobile.css → red: “capture dialogs: …” (set at 390 px)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

const DIALOGS = [
  { kind: 'set', page: 'sammlung', field: 'add-num' },
  { kind: 'part', page: 'teile', field: 'ap-num-inline' },
  { kind: 'fig', page: 'minifiguren', field: 'af-num-inline' },
];

test('capture dialogs: buttons below the fields, nothing cut off', { timeout: 240_000 }, async t => {
  const app = await startApp(t, {
    name: `capd_${process.pid}`,
    holding: async db => {
      await db.run(`INSERT INTO rb_themes (id, name) VALUES (158,'Ideas') ON CONFLICT DO NOTHING`);
      await db.run(
        `INSERT INTO rb_sets (set_num,name,year,theme_id,num_parts,source)
         VALUES ('21318-1','Baumhaus im Wald',2019,158,100,'csv') ON CONFLICT DO NOTHING`,
      );
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  for (const width of [1440, 390, 320]) {
    await b.tab('Emulation.setDeviceMetricsOverride', {
      width,
      height: 860,
      deviceScaleFactor: 1,
      mobile: width < 700,
    });
    for (const { kind, page, field } of DIALOGS)
      await t.test(`${kind} ${width} px`, async () => {
        await b.evaluate(`location.hash = '#/${page}'; true`);
        const open = `[data-click="openCapture"][data-arg="${kind}"]`;
        await until(
          `[...document.querySelectorAll('${open}')].some(x => x.checkVisibility({ visibilityProperty: true }))`,
          page,
        );
        await settle();
        await b.evaluate(
          `[...document.querySelectorAll('${open}')].find(x => x.checkVisibility({ visibilityProperty: true })).click(); true`,
        );
        await until(`document.activeElement?.id === '${field}'`, `${kind} dialog`);
        const m = await b.evaluate(`(() => {
          const modal = document.querySelector('.ovl.open .modal');
          const seen = [...modal.querySelectorAll('input, select')].filter(e => e.getClientRects().length && e.type !== 'file');
          const [cancel, add] = modal.querySelectorAll('.capture-footer button, .fg > button.full-wide');
          const box = e => e.getBoundingClientRect();
          const wide = document.createElement('canvas').getContext('2d');
          const cut = seen.filter(e => e.tagName === 'SELECT').filter(e => { const s = getComputedStyle(e);
            wide.font = s.fontWeight + ' ' + s.fontSize + ' ' + s.fontFamily;
            return wide.measureText(e.selectedOptions[0]?.textContent || '').width
              > e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) + 1; }).map(e => e.id);
          return { cancel: cancel.textContent, sameRow: Math.abs(box(cancel).top - box(add).top) < 2,
            below: Math.max(...seen.map(e => box(e).bottom)) <= box(add).top, cut,
            over: modal.scrollWidth - modal.clientWidth }; })()`);
        assert.deepEqual(m, { cancel: 'Abbrechen', sameRow: true, below: true, cut: [], over: 0 });
        if (kind === 'set') {
          await b.tab('Input.insertText', { text: 'Baumhaus' });
          await until(`!document.getElementById('add-num-list').hidden`, 'suggestions', 100);
          const lines = await b.evaluate(`(() => { const e = document.querySelector('#add-num-list .suggest-name');
            const r = document.createRange(); r.selectNodeContents(e);
            return new Set([...r.getClientRects()].map(x => Math.round(x.top))).size; })()`);
          assert.ok(lines <= 2, `the name of the suggestion runs over ${lines} lines`);
        }
        await b.evaluate(`document.querySelector('.ovl.open [data-dialog-close]').click(); true`);
        await until(`!document.querySelector('.ovl.open')`, 'closed');
      });
  }
});
