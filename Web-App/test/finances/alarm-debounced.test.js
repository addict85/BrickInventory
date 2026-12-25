/**
 * The price alert is saved while TYPING — but only once.
 *
 * Counter-check (seen red): data-input=“typing saves — and the quiet period turns it into ONE request” removed from alertBlock() in price-alert-field.js →
 * red “Typing triggered nothing at all”. The slow typing below is the second, built-in counter-check:
 * without the quiet period both speeds would send the same number of requests.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const jsdom = require(path.join(ROOT, 'node_modules', 'jsdom'));
const HTML = fs.readFileSync(path.join(ROOT, 'dist', 'public', 'index.html'), 'utf8');
const { buildTestBundle } = require('../helpers/bundle');
// The shipped bundle plus the real markup producer of the alert (price-alert-field.js).
const BUNDLE = fs.readFileSync(
  buildTestBundle(
    'alert-markup',
    "import { alertBlock } from './components/price-alert-field.js';\nwindow.__alertBlock = alertBlock;\n",
  ),
  'utf8',
);

/** The idle time from price-alert-field.js — here only to tick ABOVE and BELOW it. */
const REST = 800;

/** A window with a loaded bundle and the alert markup of the detail window. */
function win() {
  const vc = new jsdom.VirtualConsole();
  /** @type {string[]} */
  const messages = [];
  vc.on('warn', (/** @type {unknown[]} */ ...a) => messages.push(['warn', ...a].join(' ')));
  vc.on('error', (/** @type {unknown[]} */ ...a) => messages.push(['error', ...a].join(' ')));
  const dom = new jsdom.JSDOM(HTML, {
    runScripts: 'outside-only',
    url: 'http://localhost/',
    virtualConsole: vc,
  });
  const w = dom.window;
  /** @type {string[]} */
  const callIt = [];
  w.fetch = async (/** @type {string} */ u, /** @type {{ method?: string }} */ o = {}) => {
    // The startup queries (status poll and the session check beside it) are not part of the measurement.
    if (!/startup-status|\/auth\/me/.test(String(u))) callIt.push(`${o.method || 'GET'} ${u}`);
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({
        success: true,
        alerts: /** @type {unknown[]} */ ([]),
        locations: /** @type {unknown[]} */ ([]),
        alert: { condition: 'N', triggered: false },
      }),
    };
  };
  w.eval(BUNDLE);

  const d = w.document.createElement('div');
  d.innerHTML = String(w.__alertBlock('10179-1'));
  w.document.body.appendChild(d);
  // schliesse(): WITHOUT it the check hangs. startApp() in the bundle
  // polls /api/v2/startup-status every second, and this timer
  // keeps the Node process alive long after the test is done.
  return { w, callIt, messages, field: w.document.getElementById('m-alert-val'), close: () => w.close() };
}

const { sleep } = require('../helpers/time');

/** “249.90" character by character, with [takt] ms between the keystrokes.
 * @param {{ w: any; callIt: any[]; messages: any[]; field: any; close: () => any; }} f
 * @param {number} tick
 */
async function tap(f, tick, text = '249.90') {
  for (let i = 1; i <= text.length; i++) {
    f.field.value = text.slice(0, i);
    f.field.dispatchEvent(new f.w.Event('input', { bubbles: true }));
    await sleep(tick);
  }
  await sleep(REST * 2);
}

test('typing saves — and the quiet period turns it into ONE request', async () => {
  const schnell = win();
  await tap(schnell, 40);
  assert.deepEqual(schnell.messages, [], 'There were messages in the console');

  // 1. It is saved at all — that was the owner's finding.
  assert.ok(schnell.callIt.length >= 1, 'Typing triggered nothing at all — exactly the reported bug');

  // 2. And only once, not per character.
  const slow = win();
  await tap(slow, REST + 200);
  assert.ok(
    slow.callIt.length > schnell.callIt.length,
    `The debounce time changes nothing: fast ${schnell.callIt.length}, slow ` +
      `${slow.callIt.length}. Without this gap the test bench only measures itself.`,
  );
  assert.equal(
    schnell.callIt.length,
    1,
    `Fast typing produced ${schnell.callIt.length} requests: ${schnell.callIt.join(' | ')}`,
  );

  // 3. The last number wins — not the intermediate states “2" or “24".
  //    Exactly those would have remained without idle time, and a threshold at 2
  //    reports immediately.
  assert.match(schnell.callIt[0], /^PUT .*\/sets\/10179-1\/alert$/, `Not saved via PUT: ${schnell.callIt[0]}`);
  schnell.close();
  slow.close();
});

test('the response does NOT write back into the field', async () => {
  // The reason is at showAlertMarker(): whoever types “249.90" may already have set
  // the last zero after the idle time behind “249.9". A
  // reload would turn it back into “249.9" and eat the character.
  const f = win();
  await tap(f, 40);
  assert.equal(f.field.value, '249.90', 'The field was overwritten');
  assert.deepEqual(
    f.callIt.filter(r => r.startsWith('GET')),
    [],
    'After saving, the alert was reloaded — that touches the field',
  );
  f.close();
});

test('a cleared field deletes', async () => {
  // The natural gesture to get rid of an alert. A separate button next to it
  // would be a second path for the same intent.
  const f = win();
  f.field.value = '';
  f.field.dispatchEvent(new f.w.Event('input', { bubbles: true }));
  await sleep(REST * 2);
  assert.equal(f.callIt.length, 1, `Requests: ${f.callIt.join(' | ')}`);
  assert.match(f.callIt[0], /^DELETE .*\/alert\?condition=N$/, `An empty field did not delete: ${f.callIt[0]}`);
  f.close();
});
