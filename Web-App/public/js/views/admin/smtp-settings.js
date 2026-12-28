// Mail server and registration: the SMTP fields, their save with the admin password, and the registration switch.

import { t, tText } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { byId } from '../../generic/dom.js';
import { toast } from '../../generic/messages.js';
import { withAdminStepUp } from '../../generic/confirm-prompt.js';
import { viewState } from '../../core/view-state.js';

// SMTP + Registration settings load/save
/** @param {string} id @param {(field: ReturnType<typeof byId>) => unknown} set */
const setIfPresent = (id, set) => {
  const field = byId(id);
  if (field) set(field);
};

/** @param {Record<string, string> | null | undefined} settings */
export async function loadSmtpSettings(settings) {
  if (!settings) return;
  const s = settings;
  /** @type {[string, string | undefined][]} */
  const values = [
    ['smtp-host', s.smtp_host],
    ['smtp-port', s.smtp_port || '587'],
    ['smtp-user', s.smtp_user],
    ['smtp-pass', s.smtp_pass],
    ['smtp-from', s.smtp_from],
    ['smtp-tls-fp', s.smtp_tls_fingerprint],
    ['smtp-tls-ca', s.smtp_tls_ca],
  ];
  for (const [id, value] of values) setIfPresent(id, f => (f.value = value || ''));
  setIfPresent('smtp-secure', f => (f.checked = s.smtp_secure === '1'));
  setIfPresent('smtp-tls-legacy', f => (f.hidden = s.smtp_insecure_tls !== '1'));
  setIfPresent('smtp-from-unusable', f => (f.hidden = s.smtp_from_unusable !== '1'));
  setIfPresent('reg-enabled', f => (f.checked = s.registration_enabled === '1'));
  serverAdminState.loadedSmtp = JSON.stringify(smtpFormValues());
  registrationMailHint();
}

/** Without mail delivery every registration would stay unconfirmed; the toggle says so instead of staying silent. */
async function registrationMailHint() {
  const box = byId('reg-enabled'),
    hint = byId('reg-mail-hint');
  if (!box || !hint) return;
  const d = await api('GET', '/v2/auth/registration-status');
  const none = d?.mail_delivery === false;
  // An answer arriving after the page went offline must not lift the offline lock (connection.js).
  box.disabled = (none && !box.checked) || !!box.dataset.offlineLocked;
  hint.hidden = !none;
  hint.textContent = none ? tText(box.checked ? 'settings.reg_paused' : 'settings.reg_needs_mail') : '';
}

const serverAdminState = viewState(() => ({
  // The server requires the admin password whenever an SMTP value changes; it is only asked for
  // then, not on every save or test.
  loadedSmtp: '',
}));

function smtpFormValues() {
  return {
    smtp_host: byId('smtp-host')?.value.trim() || '',
    smtp_port: byId('smtp-port')?.value || '587',
    smtp_user: byId('smtp-user')?.value.trim() || '',
    smtp_pass: byId('smtp-pass')?.value || '',
    smtp_from: byId('smtp-from')?.value.trim() || '',
    smtp_secure: byId('smtp-secure')?.checked ? '1' : '0',
    smtp_tls_fingerprint: byId('smtp-tls-fp')?.value.trim() || '',
    smtp_tls_ca: byId('smtp-tls-ca')?.value.trim() || '',
  };
}

/** @returns {Promise<{ success: boolean, error?: string | null } | null>} null: the proof was cancelled */
export async function saveSmtp() {
  const values = smtpFormValues();
  // Save unchanged too when the old-exception hint is still showing: only a save clears it.
  const legacy = byId('smtp-tls-legacy');
  if (JSON.stringify(values) === serverAdminState.loadedSmtp && (!legacy || legacy.hidden)) return { success: true };
  const d = await withAdminStepUp(proof => api('POST', '/v2/settings', { ...values, ...proof }));
  if (d?.success) {
    serverAdminState.loadedSmtp = JSON.stringify(values);
    if (legacy) legacy.hidden = true;
    setIfPresent('smtp-from-unusable', f => (f.hidden = true)); // the server refuses an unusable one
    registrationMailHint();
  }
  return d;
}

export async function saveRegEnabled() {
  // The checkbox follows the server: until it answers it still shows the old state.
  const box = byId('reg-enabled'),
    want = box.checked;
  box.checked = !want;
  const d = await withAdminStepUp(proof =>
    api('POST', '/v2/settings', { registration_enabled: want ? '1' : '0', ...proof }),
  );
  if (!d) return;
  if (d.success) box.checked = want;
  toast(d.success ? t('settings.reg_saved') : d.error || t('settings.error'), d.success ? 'success' : 'error');
  registrationMailHint();
}
