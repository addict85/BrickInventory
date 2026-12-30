// Which service the market prices come from. Brick Owl's key is filled in here too, because the server refuses the
// choice without one; it is saved with its daily limit like the other services' keys (server-admin.js).
import { settingsSnapshot } from '../../core/state.js';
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

registerActions({ savePriceService });
