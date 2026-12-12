// Markup that most sessions never show (administration, setup) is not in index.html: its part
// imports the template from views/ and mounts it into the empty placeholder the page keeps, before
// the part's modules run. The placeholder stays, so navigation and dialogs keep their element.
import { translateWithin } from '../../i18n.js';
import { templateHtml } from '../core/escaping.js';
import { emit } from '../core/events.js';
import { adoptStaticMarkup } from '../core/static-markup.js';
import { fillCurrencySelects } from './currencies.js';
import { G, setHtml } from './dom.js';

/**
 * Fills the placeholder `#id` with a template, once; the content then behaves like the page's own
 * markup: translated, its actions trusted, its currency pickers filled (startup passes it missed).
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
  emit('templateMounted', id);
}
