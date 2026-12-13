/**
 * A date field shows the date in the browser's language, not the app's. Below the purchase date of
 * the capture dialogs the chosen date stands in the app's language, tied to the field. jsdom's
 * browser language is en-US, the app's German: the line is needed. Real bundle in jsdom.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  openCapture() without the echoDate() call → red: “no line below the date field”
 *   B  the input/change listener removed from form.js → red: the date after the change (“5. März 2024”)
 *   C  data-date-echo removed from #add-date → red: “no line below the date field”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi } = require('../helpers/ui');

test('purchase date: shows today in the app language and follows a new date', async () => {
  const { w, d } = await openUi();
  try {
    d.querySelector('button[data-click="openCapture"][data-arg="set"]').click();
    const field = d.getElementById('add-date');
    const line = d.getElementById('add-date-echo');
    assert.ok(line, 'no line below the date field');
    const today = new w.Date(`${field.value}T00:00:00`);
    const expected = new Intl.DateTimeFormat('de-CH', { day: 'numeric', month: 'long', year: 'numeric' }).format(today);
    assert.equal(line.hidden, false);
    assert.equal(line.textContent, expected);
    assert.ok(field.getAttribute('aria-describedby').split(' ').includes('add-date-echo'));
    field.value = '2024-03-05';
    field.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.equal(line.textContent, '5. März 2024');
  } finally {
    w.close();
  }
});
