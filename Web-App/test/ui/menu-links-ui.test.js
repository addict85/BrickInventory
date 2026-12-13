/**
 * The entries of “Mehr” and of the user menu are links to their address, like the main bar: a plain
 * click switches in place, a click with Ctrl (new tab) is left to the browser. Real bundle in jsdom.
 *
 * Counter-checks (each alone, bundle rebuilt):
 *   A  the trash entry in views/more/more.html back to a <button> → red: “entries are links to their
 *      address”
 *   B  inPlace() in navigation.js always taking the click → red: “a click with Ctrl is left to the
 *      browser” (the view switched, the default prevented)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

test('entries are links to their address', async () => {
  const { w, d } = await openUi({});
  try {
    const trash = d.querySelector('#tab-more [data-more-id="trash"]');
    assert.equal(trash.tagName, 'A');
    assert.equal(trash.getAttribute('href'), '#/papierkorb');
    assert.equal(d.querySelector('#umenu-pop [data-more-id="household"]').getAttribute('href'), '#/haushalt');
    const click = new w.MouseEvent('click', { bubbles: true, cancelable: true });
    trash.dispatchEvent(click);
    assert.ok(await waitFor(() => d.getElementById('tab-trash').classList.contains('active')), 'trash open');
    assert.equal(click.defaultPrevented, true, 'a plain click switches in place');
  } finally {
    w.close();
  }
});

test('a click with Ctrl is left to the browser', async () => {
  const { w, d } = await openUi({});
  try {
    const alerts = d.querySelector('#tab-more [data-more-id="alerts"]');
    const click = new w.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
    alerts.dispatchEvent(click);
    assert.equal(click.defaultPrevented, false);
    assert.equal(d.getElementById('tab-alerts').classList.contains('active'), false);
  } finally {
    w.close();
  }
});
