// Markup most sessions never show lives in views/; its part mounts it into the placeholder the page keeps,
// so navigation and dialogs keep their element.
import { translateWithin } from '../../i18n.js';
import { templateHtml } from '../core/escaping.js';
import { emit } from '../core/events.js';
import { adoptStaticMarkup } from '../core/static-markup.js';
import { loggedInAccount } from '../core/state.js';
import { fillCurrencySelects } from './currencies.js';
import { G, setHtml } from './dom.js';

/**
 * Once; the content then behaves like the page's own markup (translated, trusted, pickers filled).
 * @param {string} id
 * @param {ViewTemplate} template
 */
export function mountTemplate(id, template) {
  const slot = G(id);
  if (!slot || slot.childElementCount) return;
  setHtml(slot, templateHtml(template));
  adoptStaticMarkup(slot);
  translateWithin(slot);
  fillCurrencySelects(slot);
  if (loggedInAccount?.isAdmin)
    for (const el of slot.querySelectorAll('.admin-only')) /** @type {HTMLElement} */ (el).hidden = false;
  emit('templateMounted', id);
}
