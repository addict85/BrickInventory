/**
 * The main navigation consists of links (#/path), not buttons: a screen reader announces them as
 * navigation, aria-current names the open page, and Ctrl/middle click opens a new tab. A plain
 * click switches in place without reloading. Real bundle in jsdom.
 *
 * Counter-checks (measured 08.12.2026, each alone, bundle rebuilt):
 *   A  the finance tab in index.html back to <button type="button"> without href → red:
 *      “every tab is a link to its path”
 *   B  in navigation.js `ev.preventDefault()` removed → red: “a plain click switches in place”
 *   C  in navigation.js the modifier check removed → red: “Ctrl click is left to the browser”
 *   D  in markGroup the `x.setAttribute('aria-current', 'page')` removed → red:
 *      “a plain click switches in place”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, tick } = require('./helpers/ui');

const PATHS = {
  gallery: 'sammlung',
  parts: 'teile',
  minifigs: 'minifiguren',
  finance: 'finanzen',
  catalog: 'katalog',
  wanted: 'merkliste',
  more: 'mehr',
  partslist: 'bauliste',
  settings: 'einstellungen',
  monitor: 'hintergrund',
};

let _o;
async function ui() {
  _o ??= await openUi();
  return _o;
}
test.after(() => _o?.w.close());

test('every tab is a link to its path', async () => {
  const { d, w } = await ui();
  const tabs = [...d.querySelectorAll('nav .ntab')];
  assert.equal(tabs.length, Object.keys(PATHS).length);
  for (const t of tabs) {
    assert.ok(t instanceof w.HTMLAnchorElement, `${t.dataset.tab} is no link`);
    assert.equal(t.getAttribute('href'), `#/${PATHS[t.dataset.tab]}`, `${t.dataset.tab}: wrong href`);
  }
});

test('a plain click switches in place', async () => {
  const { d, w } = await ui();
  const fin = d.querySelector('.ntab[data-tab="finance"]');
  const ev = new w.MouseEvent('click', { bubbles: true, cancelable: true });
  fin.dispatchEvent(ev);
  await tick(50);
  assert.equal(ev.defaultPrevented, true, 'the browser follows the link itself');
  assert.equal(w.location.hash, '#/finanzen');
  assert.ok(d.getElementById('tab-finance').classList.contains('active'), 'finances not shown');
  assert.deepEqual(
    [...d.querySelectorAll('nav .ntab[aria-current="page"]')].map(t => t.dataset.tab),
    ['finance'],
  );
});

test('Ctrl click is left to the browser', async () => {
  const { d, w } = await ui();
  const cat = d.querySelector('.ntab[data-tab="catalog"]');
  // The listener runs first; stop the actual navigation afterwards, jsdom would otherwise follow the hash.
  let prevented = null;
  const look = ev => {
    prevented = ev.defaultPrevented;
    ev.preventDefault();
  };
  w.addEventListener('click', look);
  cat.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
  w.removeEventListener('click', look);
  await tick(30);
  assert.equal(prevented, false, 'Ctrl click intercepted');
  assert.equal(d.getElementById('tab-catalog').classList.contains('active'), false, 'Ctrl click switched in place');
});
