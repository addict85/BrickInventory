// Names whose market prices are shown, with the link both services ask for wherever their data appears.
import { tText } from '../../i18n.js';
import { html, safeUrl } from '../core/escaping.js';
import { settingsSnapshot } from '../core/state.js';
import { newTabHint } from '../generic/dom.js';

const SERVICES = {
  bricklink: { name: 'BrickLink', url: 'https://www.bricklink.com' },
  brickowl: { name: 'Brick Owl', url: 'https://www.brickowl.com' },
};

/** @param {{ name: string, url: string }} service */
const link = service =>
  html`<a href="${safeUrl(service.url)}" target="_blank" rel="noopener noreferrer">${service.name}${newTabHint()}</a>`;

/** The service an answer names, else the installation's; null where neither is known (a guest at an older
 * answer): a wrong name would be worse than none. @param {string | null | undefined} [named]
 * @param {'bricklink' | 'brickowl' | null | undefined} [older] whose prices from before a switch the history still shows */
export function priceSource(named, older) {
  const id = named ?? (settingsSnapshot ? settingsSnapshot.price_service || 'bricklink' : null);
  const service = id === 'brickowl' || id === 'bricklink' ? SERVICES[id] : null;
  if (!service) return null;
  const before = older ? html` · ${tText('price.source_older')} ${link(SERVICES[older])}` : '';
  return html`<span class="price-source">${tText('price.source')} ${link(service)}${before}</span>`;
}
