// Names whose market prices are shown, with the link both services ask for wherever their data appears.
import { tText } from '../../i18n.js';
import { html, safeUrl } from '../core/escaping.js';
import { settingsSnapshot } from '../core/state.js';
import { newTabHint } from '../generic/dom.js';

const SERVICES = {
  bricklink: { name: 'BrickLink', url: 'https://www.bricklink.com' },
  brickowl: { name: 'Brick Owl', url: 'https://www.brickowl.com' },
};

/** The service an answer names, else the installation's; null where neither is known (a guest at an older
 * answer): a wrong name would be worse than none. @param {string | null | undefined} [named] */
export function priceSource(named) {
  const id = named ?? (settingsSnapshot ? settingsSnapshot.price_service || 'bricklink' : null);
  const service = id === 'brickowl' || id === 'bricklink' ? SERVICES[id] : null;
  if (!service) return null;
  return html`<span class="price-source">${tText('price.source')} <a href="${safeUrl(service.url)}" target="_blank" rel="noopener noreferrer">${service.name}${newTabHint()}</a></span>`;
}
