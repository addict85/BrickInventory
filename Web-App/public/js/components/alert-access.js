// Why a price alert cannot fire without access to the price service, with the way out: the administrator enters the
// access, everyone else asks one. In the set's dialog and on the page of the alerts.
import { tText } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { loggedInAccount } from '../core/state.js';

export function alertAccessText() {
  const way = loggedInAccount?.isAdmin
    ? html`<button type="button" class="text-button" data-click="openPriceServiceSettings">${tText('finance.no_access_enter')}</button>`
    : tText('finance.no_access_ask');
  return html`${tText('detail.alert_no_access')} ${way}`;
}
