/**
 * The log window in real Chrome, which opens as a second window: axe without a finding, level buttons with
 * aria-pressed matching .active, and the search marks hits without breaking escaped markup.
 *
 * Counter-checks (measured 05.11.2026, each alone, bundle rebuilt):
 *   A  in the log window aria-pressed removed from the info button → red:
 *      “log window”
 *   B  (06.11.2026) in logviewer.js an <img> without alt appended → red:
 *      “log window” (axe in the frame); A repeated on 06.11. in the frame.
 *   C  (06.12.2026) highlight() in logviewer.js split the escaped markup again instead of the
 *      raw text → red: “log window” (the search “lt” showed `&lt;b>` as text)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const { AXE } = require('../helpers/layout-measurement');

const LOG_MARKUP = 'Halt <b>Salto</b> & "q"';

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;

/** @param {import('node:test').TestContext} _t @param {import('../helpers/app-browser').App} a */
async function logWindow(_t, a) {
  const { b, until, db } = a;
  await db.run(`INSERT INTO app_logs (level, message) VALUES ('error', $1)`, [LOG_MARKUP]);
  await b.evaluate(`document.querySelector('.ntab[data-tab="monitor"]').click(); true`);
  await until(`!!document.querySelector('[data-click="openLogViewer"]')`, 'Hintergrundarbeiten');
  // A separate window like window.open(), but in the frame of the same page: with its own
  // Trusted Types policies (logviewer.js creates “app” itself) and reachable for axe.
  await b.evaluate(`window.open = () => { const f = document.createElement('iframe'); f.id = 'lv-rahmen';
    f.title = 'Protokoll'; f.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;border:0;z-index:2147483647';
    document.body.append(f); return f.contentWindow; };
    document.querySelector('[data-click="openLogViewer"]').click(); true`);
  const within = (/** @type {string} */ expression) =>
    `(() => { const document = window.document.getElementById('lv-rahmen')?.contentDocument; return !!document && (${expression}); })()`;
  await until(
    within(`!!document.getElementById('log-wrap') && !!document.getElementById('btn-info')`),
    'Protokollfenster',
  );
  // logviewer.js loads afterwards; only its first list shows that the buttons are wired.
  await until(within(`/^\\d+ \\/ \\d+/.test(document.getElementById('status')?.textContent || '')`), 'Log loaded');
  // axe in its own world of the frame: there the frame's CSP does not apply to eval.
  const { frameTree } = await b.tab('Page.getFrameTree');
  const frame = (frameTree.childFrames || []).at(-1)?.frame;
  assert.ok(frame, 'no frame for the log window');
  const { executionContextId } = await b.tab('Page.createIsolatedWorld', { frameId: frame.id, worldName: 'axe' });
  await b.tab('Runtime.evaluate', { contextId: executionContextId, expression: `${AXE};0` });
  const { result } = await b.tab('Runtime.evaluate', {
    contextId: executionContextId,
    awaitPromise: true,
    returnByValue: true,
    expression: `axe.run(document, { resultTypes: ['violations'] }).then(r =>
      r.violations.flatMap(v => v.nodes.slice(0, 4).map(n => v.id + ': ' + n.target.join(' '))))`,
  });
  const axe = result.value;
  assert.deepEqual(axe, []);
  const levels = await b.evaluate(
    within(
      `[...document.querySelectorAll('.lvbtn')].map(k => [k.id, k.classList.contains('active'), k.getAttribute('aria-pressed')])`,
    ),
  );
  assert.ok(levels.length >= 3, `only ${levels.length} level buttons`);
  for (const [id, active, pressed] of levels) assert.equal(pressed, String(active), id);
  const prior = await b.evaluate(within(`document.getElementById('btn-info').getAttribute('aria-pressed')`));
  await b.evaluate(within(`document.getElementById('btn-info').click() ?? true`));
  assert.equal(
    await b.evaluate(within(`document.getElementById('btn-info').getAttribute('aria-pressed')`)),
    String(prior !== 'true'),
    'the info button does not report its state',
  );
  assert.equal(await b.evaluate(within(`document.getElementById('status').getAttribute('role')`)), 'status');
  // The search "lt" also occurs inside the escaped `&lt;`: the text must stay intact, only the hits marked.
  const found = await b.evaluate(
    within(`(() => { const s = document.getElementById('search'); s.value = 'lt';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      const row = [...document.querySelectorAll('#log-wrap .msg')].find(m => m.textContent.includes('Halt'));
      return row ? [row.textContent, [...row.querySelectorAll('mark')].map(m => m.textContent)] : null; })()`),
  );
  assert.deepEqual(found, [LOG_MARKUP, ['lt', 'lt']]);
  await b.evaluate(`document.getElementById('lv-rahmen').remove(); true`);
}

test('log window', { concurrency: 1, timeout: 300_000 }, async t => {
  const a = await startApp(t, { name: `r17_${process.pid}`, holding: patternHousehold, allDesigns: true });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  // The PDF viewer uploads an instruction; otherwise it would stay for the next account with the same number.
  t.after(() =>
    require('node:fs').rmSync(require('node:path').join(__dirname, '..', '..', 'data', 'uploads', String(a.uid)), {
      recursive: true,
      force: true,
    }),
  );
  await a.settle();
  await a.b.evaluate(`document.querySelector('#setup-modal.open [data-click="setupLater"]')?.click(); true`);
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['log window', logWindow]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
