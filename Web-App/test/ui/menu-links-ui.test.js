/**
 * The entries of “Mehr” and of the user menu are links to their address, like the main bar: a plain
 * click switches in place, a click with Ctrl (new tab) is left to the browser. Real bundle in jsdom.
 *
 * Counter-checks (each alone, bundle rebuilt):
 *   A  the trash entry in views/more/more.html back to a <button> → red: “entries are links to their
 *      address”
 *   B  inPlace() in navigation.js always taking the click → red: “a click with Ctrl is left to the
 *      browser” (the view switched, the default prevented)
 *   C  a word of BrickLink's notice changed in views/more/more.html → red: “More shows BrickLink's notice …”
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
    assert.equal(d.querySelector('#umenu-pop [data-more-id="profile"]').getAttribute('href'), '#/konto');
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

test("More shows BrickLink's notice word for word and an address for questions", async () => {
  const { w, d } = await openUi({ language: 'fr' });
  try {
    const notes = [...d.querySelectorAll('#tab-more .more-note')];
    // Spelled out: the API terms prescribe the wording, in every language of the interface.
    const notice =
      "The term 'BrickLink' is a trademark of the LEGO Group BrickLink. This application uses the BrickLink API " +
      'but is not endorsed or certified by LEGO BrickLink, Inc.';
    const shown = notes.find(n => n.textContent === notice);
    assert.ok(shown, notes.map(n => n.textContent).join('\n'));
    assert.equal(shown.getAttribute('lang'), 'en');
    assert.ok(notes.some(n => n.querySelector('a[href^="mailto:"]')));
  } finally {
    w.close();
  }
});
