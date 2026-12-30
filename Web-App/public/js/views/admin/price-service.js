// Which service the market prices come from, and Brick Owl's key. Both belong together: the server refuses
// Brick Owl without a key, and starts loading its prices as soon as one is saved.
import { settingsSnapshot } from '../../core/state.js';
import { tText } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { byId } from '../../generic/dom.js';
import { reportAtField, showError } from '../../generic/messages.js';
import { withAdminStepUp } from '../../generic/confirm-prompt.js';
import { registerActions } from '../../core/registry.js';

/** @param {Record<string, string>} s */
export function loadPriceService(s) {
  byId('bo-key').value = s.brickowl_api_key || '';
  byId('mon-price-service').value = s.price_service || 'bricklink';
}

async function savePriceService() {
  const sel = byId('mon-price-service');
  const want = sel.value;
  const before = settingsSnapshot?.price_service || 'bricklink';
  const d = await withAdminStepUp(proof => api('POST', '/v2/settings', { price_service: want, ...proof }));
  if (d?.success) {
    if (settingsSnapshot) settingsSnapshot.price_service = want;
    reportAtField(sel);
    return;
  }
  // Refused or cancelled: the choice shows what still counts.
  sel.value = before;
  if (d) showError(d);
}

async function saveBrickowlKey() {
  const key = byId('bo-key').value;
  const d = await withAdminStepUp(proof => api('POST', '/v2/settings', { brickowl_api_key: key, ...proof }));
  if (!d) return;
  if (d.success) reportAtField(byId('btn-sav-bo'), key.trim() ? undefined : tText('settings.access_removed'));
  else showError(d);
}

registerActions({ savePriceService, saveBrickowlKey });
