// Markup most sessions never show lives in views/; its part mounts it into the placeholder the page keeps,
// so navigation and dialogs keep their element.
import { translateWithin } from '../../i18n.js';
import { templateHtml } from '../core/escaping.js';
import { emit } from '../core/events.js';
import { adoptStaticMarkup } from '../core/static-markup.js';
import { loggedInAccount } from '../core/state.js';
import { fillCurrencySelects } from './currencies.js';
import { byId, setHtml } from './dom.js';
import { drawPageHeads } from './page-head.js';

/**
 * What every mounted piece needs before anyone sees it: trusted, translated, pickers filled.
 * @param {HTMLElement} root
 */
function prepare(root) {
  drawPageHeads(root);
  adoptStaticMarkup(root);
  translateWithin(root);
  fillCurrencySelects(root);
  if (loggedInAccount?.isAdmin)
    for (const el of root.querySelectorAll('.admin-only')) /** @type {HTMLElement} */ (el).hidden = false;
}

/**
 * Once; the content then behaves like the page's own markup (translated, trusted, pickers filled).
 * @param {string} id
 * @param {ViewTemplate} template
 */
export function mountTemplate(id, template) {
  const slot = byId(id);
  if (!slot || slot.childElementCount) return;
  setHtml(slot, templateHtml(template));
  prepare(slot);
  emit('templateMounted', id);
}

/**
 * A template whose root element carries its own id (a tab or a dialog) takes the place of the empty
 * placeholder with that id, so tabs and dialogs keep their order on the page; without one it joins the
 * page's end. Mounting twice keeps the first. Returns the element.
 * @param {ViewTemplate} template
 * @returns {HTMLElement}
 */
export function mountView(template) {
  const box = document.createElement('div');
  setHtml(box, templateHtml(template));
  const root = /** @type {HTMLElement} */ (box.firstElementChild);
  const slot = byId(root.id);
  if (slot?.childElementCount) return slot;
  prepare(root);
  if (slot) {
    // The placeholder's classes are current (navigation may have marked it active), the template's are not.
    root.className = slot.className;
    slot.replaceWith(root);
  } else document.body.append(root);
  emit('templateMounted', root.id);
  return root;
}
