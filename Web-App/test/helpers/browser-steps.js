/**
 * Small steps the long browser checks share: a node's text, closing open dialogs, the window size and
 * moving to a view by its address.
 */

/** The trimmed text of the first match, as an expression for evaluate(). @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;
const CLOSE = `document.querySelectorAll('.ovl.open [data-dialog-close]').forEach(x => x.click()); true`;

/** @param {any} b @param {number} width @param {boolean} phone @param {number} [height] */
async function size(b, width, phone, height) {
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: height || (phone ? 844 : 900),
    deviceScaleFactor: 1,
    mobile: phone,
  });
}

/** Closes dialogs, opens `hash` and waits for `ready`. @param {any} a @param {string} hash @param {string} ready @param {string} was */
async function go(a, hash, ready, was) {
  await a.b.evaluate(CLOSE);
  await a.b.evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
  await a.until(ready, was, 200);
  await a.settle(5000);
}

/** A real key via the DevTools protocol: only it triggers the implicit submission of a form.
 * @param {any} b @param {string} key @param {number} vk */
async function taste(b, key, vk) {
  await b.tab('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key,
    code: key,
    windowsVirtualKeyCode: vk,
    ...(key === 'Enter' ? { text: '\r' } : {}),
  });
  await b.tab('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: vk });
}

module.exports = { text, CLOSE, size, go, taste };
