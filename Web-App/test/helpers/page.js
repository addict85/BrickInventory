/**
 * The app's page as markup, the way a session ends up with it: dist/public/index.html with every view and
 * dialog that mounts on demand (generic/templates.js mountView) in its placeholder. For tests that read
 * the page without running it (form rules, layout in Chrome); a test that runs the app gets the same
 * through the bundle.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

/** Templates whose root carries an id: a tab or a dialog that takes its placeholder's place. */
function viewTemplates() {
  const views = path.join(ROOT, 'views');
  return fs
    .readdirSync(views, { recursive: true, encoding: 'utf8' })
    .filter(f => f.endsWith('.html') && !['index.html', 'share.html'].includes(f))
    .map(f => fs.readFileSync(path.join(views, f), 'utf8'));
}

/** @returns {string} */
function pageWithViews() {
  require('../../scripts/build-frontend').placeDeliverySafe();
  const { JSDOM } = require(path.join(ROOT, 'node_modules', 'jsdom'));
  const d = new JSDOM(fs.readFileSync(path.join(ROOT, 'dist', 'public', 'index.html'), 'utf8')).window.document;
  for (const text of viewTemplates()) {
    const box = d.createElement('div');
    box.innerHTML = text;
    const root = box.firstElementChild;
    const slot = root?.id ? d.getElementById(root.id) : null;
    if (!root || !slot || slot.childElementCount) continue;
    root.className = slot.className;
    slot.replaceWith(root);
  }
  // The heads as generic/page-head.js draws them when a view mounts.
  const { moduleWindow } = require('./bundle');
  const w = moduleWindow({ head: 'generic/page-head.js' }, { html: `<!DOCTYPE html>\n${d.documentElement.outerHTML}` });
  w.__modules.head.drawPageHeads(w.document);
  return `<!DOCTYPE html>\n${w.document.documentElement.outerHTML}`;
}

module.exports = { pageWithViews };
