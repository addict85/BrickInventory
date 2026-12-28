// The switches for lookups at sites without an interface of their own (balance at LEGO, instruction scans).
import { t } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { byId } from '../../generic/dom.js';
import { toast } from '../../generic/messages.js';
import { withAdminStepUp } from '../../generic/confirm-prompt.js';
import { registerActions } from '../../core/registry.js';

/** Setting key → checkbox. @type {Record<string, string>} */
const SWITCHES = { gift_card_balance_lookup: 'lookup-balance', brickinstructions_scans: 'lookup-scans' };

/** @param {Record<string, string>} s */
export function loadThirdPartyLookups(s) {
  for (const [key, id] of Object.entries(SWITCHES)) byId(id).checked = s[key] === '1';
}

/** @param {string} key */
async function saveThirdPartyLookup(key) {
  // The checkbox follows the server: until it answers it still shows the old state.
  const box = byId(SWITCHES[key] ?? '');
  const want = box.checked;
  box.checked = !want;
  const d = await withAdminStepUp(proof => api('POST', '/v2/settings', { [key]: want ? '1' : '0', ...proof }));
  if (!d) return;
  if (d.success) box.checked = want;
  toast(d.success ? t('settings.lookup_saved') : d.error || t('settings.error'), d.success ? 'success' : 'error');
}

registerActions({ saveThirdPartyLookup });
