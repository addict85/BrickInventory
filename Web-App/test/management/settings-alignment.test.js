/**
 * The settings align their columns with each other, not with the text length: the real household and
 * storage location views on the real page and stylesheet.
 *
 * Counter-checks (seen red, each alone):
 *   a) `display:grid` removed from .household-list in styles.css → case 1 red
 *   b) the location rows in storage-locations.js `display:flex` instead of `display:contents` → case 2 red
 *   c) (08.12.2026, layout now in classes, checked as computed style) class="contents" removed from the
 *      location rows → case 2 red; from the household rows → case 1 red
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { moduleWindow } = require('../helpers/bundle');

const HTML = fs.readFileSync(path.join(__dirname, '..', '..', 'dist', 'public', 'index.html'), 'utf8');
const CSS = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'styles.css'), 'utf8');

/** A view module on the real page with the real stylesheet; `answers` per API path.
 * @param {string} name
 * @param {string} file
 * @param {Record<string, unknown>} answers
 */
function view(name, file, answers) {
  const w = moduleWindow(
    { [name]: file },
    { html: HTML, fetch: url => answers[url.split('?')[0]] ?? answers[url] ?? { success: true } },
  );
  const style = w.document.createElement('style');
  style.textContent = CSS;
  w.document.head.append(style);
  return w;
}

test('the linked accounts are in two columns, not new per row', async () => {
  const w = view('household', 'views/household/household.js', {
    '/v2/settings/household': {
      success: true,
      is_sub: false,
      currency: 'CHF',
      sub_accounts: [
        { id: 1, username: 'emily.bigolin' },
        { id: 2, username: 'alessio.bigolin' },
        { id: 3, username: 'eliano.bigolin' },
      ],
    },
  });
  await w.__modules.household.loadHousehold();
  const dom = { window: w };
  const list = dom.window.document.querySelector('#household-state ul');
  assert.ok(list, 'The list of linked accounts was not created');
  // The grid stands in styles.css (.household-list); minmax(0, …) lets the
  // columns shrink at large font sizes instead of widening the page.
  assert.ok(list.classList.contains('household-list'), 'The list does not carry the class household-list');
  const computed = w.getComputedStyle(list);
  const style = `display:${computed.display};grid-template-columns:${computed.gridTemplateColumns}`;
  assert.match(
    style,
    /display\s*:\s*grid/,
    `The LIST carries no grid („${style}“) — then every row aligns ` + 'on its own, and the buttons are staggered.',
  );
  assert.match(
    style,
    /grid-template-columns\s*:\s*minmax\(0(px)?,\s*max-content\)\s+minmax\(0(px)?,\s*max-content\)/,
    'The list does not have two content columns — without them the rows share ' + 'no common width',
  );

  const lines = [...list.querySelectorAll('li')];
  assert.equal(lines.length, 3, `${lines.length} rows instead of 3`);
  for (const li of lines) {
    assert.equal(
      w.getComputedStyle(li).display,
      'contents',
      'A row creates a box of its own — then its cells are NOT ' +
        'in the columns of the list, and the alignment is gone again',
    );
  }
  // And every row delivers exactly two cells — otherwise the columns shift
  // from the first row that is built differently.
  for (const li of lines) {
    assert.equal(
      li.children.length,
      2,
      `A row has ${li.children.length} cells instead of 2 — with display:contents ` +
        'every cell counts separately in the grid, one too many shifts everything after it',
    );
  }
  assert.equal(
    list.querySelectorAll('[data-click="unlinkHousehold"]').length,
    3,
    'Not every row has its remove button',
  );
});

test('the storage locations are laid out like a table', async () => {
  // Three places with content, one empty, so that the column "occupancy" gets texts of different lengths;
  // the occupancy is keyed on `location`, not on `name`.
  const w = view('storage', 'views/locations/storage-locations.js', {
    '/v2/storage/locations': {
      success: true,
      locations: [
        { id: 1, name: 'Büro' },
        { id: 2, name: 'Estrich' },
        { id: 3, name: 'Zimmer Alessio' },
        { id: 4, name: 'Zimmer Emily' },
      ],
      preset: { id: 2 },
    },
    '/v2/storage': {
      success: true,
      locations: [
        { location: 'Büro', sets: 24, parts: 0, minifigs: 0 },
        { location: 'Estrich', sets: 406, parts: 0, minifigs: 0 },
        { location: 'Zimmer Alessio', sets: 2, parts: 0, minifigs: 0 },
      ],
    },
  });
  const d = w.document;
  await w.__modules.storage.loadLocationManagement();
  {
    const raster = [...d.querySelectorAll('#storage-list > div')].find(x => w.getComputedStyle(x).display === 'grid');
    assert.ok(
      raster,
      'There is no grid container — then every row aligns ' + 'on its own, and the input fields have different lengths',
    );
    const style = `grid-template-columns:${w.getComputedStyle(raster).gridTemplateColumns}`;
    assert.match(
      style,
      /grid-template-columns\s*:\s*minmax\(0(px)?,\s*1fr\)\s+max-content\s+max-content\s+max-content/,
      `The grid does not have the four expected columns (${style}). minmax(0,1fr) ` +
        'and not 1fr: a long location name would otherwise burst the column.',
    );

    const lines = [...raster.children];
    assert.equal(lines.length, 4, `${lines.length} rows instead of 4`);
    for (const entry of lines) {
      assert.equal(
        w.getComputedStyle(entry).display,
        'contents',
        'A location row creates a box of its own — then it has ' + 'its own column widths again',
      );
      assert.equal(
        entry.children.length,
        4,
        `A row has ${entry.children.length} cells instead of 4 (field, usage, star, trash can)`,
      );
    }
    // The separator line sat on the row; a display:contents element cannot
    // carry a border. It must lie on the CELLS, otherwise it is gone.
    for (const cell of lines[0].children) {
      assert.notEqual(
        w.getComputedStyle(cell).borderBottomStyle,
        'none',
        'A cell carries no divider — with display:contents the line ' +
          'is otherwise gone, because the row no longer has a box',
      );
    }
  }
});
