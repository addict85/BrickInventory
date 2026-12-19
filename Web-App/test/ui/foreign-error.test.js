/**
 * The safety net of public/js/generic/error-capture.js reports only OUR errors, through both window listeners.
 *
 * Counter-checks (seen red, each alone):
 *   A  fromUs() always returns true → red “an extension triggers no error with us”
 *   B  fromUs() without the slash after the origin → red “a foreign host with our name …”
 *   C  the fromUs() check removed from the 'error' listener → red “an extension triggers no error with us”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { moduleWindow } = require('../helpers/bundle');

const UNS = 'https://lego.bigolin.online';
/** @param {string} message @param {string} stack */
const withStack = (message, stack) => Object.assign(new Error(message), { stack: stack });

/** Whether an unhandled error reaches the net, per listener: it logs before it throttles the toast.
 * @param {{ message?: string } | string} error
 */
function reported(error) {
  const w = moduleWindow(
    { capture: 'generic/error-capture.js' },
    { url: UNS + '/', html: '<!doctype html><body><div id="toasts"></div></body>' },
  );
  /** @type {Record<string, boolean>} */
  const seen = { unhandledrejection: false, error: false };
  let current = '';
  w.console.error = () => {
    seen[current] = true;
  };
  w.console.warn = () => {};
  w.__modules.capture.bindGlobalErrorHandlers();
  for (const name of ['unhandledrejection', 'error']) {
    current = name;
    const ev = new w.Event(name);
    Object.assign(
      ev,
      name === 'error'
        ? { error, message: String(typeof error === 'string' ? '' : (error?.message ?? '')) }
        : { reason: error },
    );
    w.dispatchEvent(ev);
  }
  w.close();
  return seen;
}
/** @param {boolean} value */
const both = value => ({ unhandledrejection: value, error: value });

test('an extension triggers no error with us', () => {
  const metamask = withStack(
    'Failed to connect to MetaMask',
    'Error: MetaMask extension not found\n' +
      '    at Object.connect (chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn/inpage.js:4:42708)\n' +
      '    at chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn/inpage.js:7:84292',
  );
  assert.deepEqual(reported(metamask), both(false), 'MetaMask counts as our error');
  assert.deepEqual(reported(withStack('x', 'Error: x\n    at moz-extension://abc/inpage.js:1:1')), both(false));
  assert.deepEqual(reported(withStack('x', 'Error: x\n    at https://cdn.example.com/w.js:1:1')), both(false));
});

test('our own errors still arrive', () => {
  assert.deepEqual(
    reported(withStack('kaputt', `TypeError: kaputt\n    at h (${UNS}/js/app.bundle.js:428:12)`)),
    both(true),
  );
  assert.deepEqual(reported(withStack('kaputt', `Error: kaputt\n    at ${UNS}/:17:3`)), both(true));
  // An extension that calls OUR code: the stack names both, and one address of ours suffices.
  assert.deepEqual(
    reported(
      withStack('x', `Error: x\n    at chrome-extension://abc/inpage.js:1:1\n    at ${UNS}/js/app.bundle.js:9:1`),
    ),
    both(true),
  );
});

test('when in doubt the error counts as ours', () => {
  // A concealed own error costs more than a reported foreign one.
  assert.deepEqual(reported(withStack('x', 'Error: x\n    at <anonymous>')), both(true));
  assert.equal(reported('only a text').unhandledrejection, true, 'a rejection without a stack is swallowed');
});

test('a foreign host with our name as its start does not count as ours', () => {
  assert.deepEqual(reported(withStack('x', `Error: x\n    at ${UNS}.boeswillig.example/w.js:1:1`)), both(false));
});
