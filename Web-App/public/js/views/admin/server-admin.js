// Server administration; fills its fields on 'settingsApplied'.
import { stored } from '../../core/storage.js';
import { emit, subscribe } from '../../core/events.js';
import { registerTarget } from '../../core/targets.js';
import { registerActions } from '../../core/registry.js';
import { locale, t, tRaw } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { ico, G, buttonBusy, setHtml } from '../../generic/dom.js';
import { applyTheme } from '../../components/account.js';
import { reportAtField, toast, showError } from '../../generic/messages.js';
import { reportSection } from '../../generic/router.js';
import { clearerReason } from '../../components/components.js';
import { loggedInAccount, settingsSnapshot } from '../../core/state.js';
import { html } from '../../core/escaping.js';
import { confirmDelete, withAdminStepUp } from '../../generic/confirm-prompt.js';
import { DEFAULT_CURRENCY } from '../../generic/currencies.js';
import { loadMonitor, loadSchedules, stopMonitor } from '../../components/monitor.js';
import { registerView } from '../../core/view-hooks.js';
import { viewState } from '../../core/view-state.js';
import { frameEmpty } from '../../components/view-frame.js';

/** The global settings are for administrators. Anyone else who gets here (the dispatcher loads every
 * part as its last resort) sees a sentence instead of an empty page; the server refuses them anyway. */
function applyAccess() {
  if (!loggedInAccount) return;
  const admin = !!loggedInAccount.isAdmin;
  for (const id of ['usermgmt', 'global-settings-grid', 'global-settings-label']) G(id).hidden = !admin;
  for (const id of ['bl-ao', 'rb-ao', 'bs-ao']) G(id).hidden = admin;
  const note = G('settings-no-access');
  note.hidden = admin;
  if (admin) note.replaceChildren();
  else frameEmpty(note, { ico: 'lock', title: tRaw('settings.no_access'), text: tRaw('settings.no_access_text') });
}
subscribe('appShown', applyAccess);

/** @param {Record<string, string>} s */
function applyServerSettings(s) {
  const _set = (/** @type {string} */ id, /** @type {string} */ v) => {
    const el = G(id);
    if (el) el.value = v;
  };
  _set('mon-default-currency', s.default_currency || DEFAULT_CURRENCY);
  if (loggedInAccount?.isAdmin) {
    _set('bl-ck', s.bricklink_consumer_key || '');
    _set('bl-cs', s.bricklink_consumer_secret || '');
    _set('bl-tok', s.bricklink_token || '');
    _set('bl-ts', s.bricklink_token_secret || '');
    _set('rb-key', s.rebrickable_api_key || '');
    _set('bs-key', s.brickset_api_key || '');
    _set('mon-app-theme', s.app_theme || 'classic');
    // s.app_theme is the theme in effect for THIS account; here the admin sets the default.
    api('GET', '/v2/settings/theme').then(d => {
      if (d.success) _set('mon-app-theme', d.preset ?? 'classic');
    });
    emit('usersChanged');
    loadSmtpSettings(s);
  }
  if (loggedInAccount?.isAdmin) loadRateLimitStats();
}
subscribe('settingsApplied', applyServerSettings);

// SMTP + Registration settings load/save
/** @param {string} id @param {(field: ReturnType<typeof G>) => unknown} set */
const setIfPresent = (id, set) => {
  const field = G(id);
  if (field) set(field);
};

/** @param {Record<string, string> | null | undefined} settings */
async function loadSmtpSettings(settings) {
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
  setIfPresent('reg-enabled', f => (f.checked = s.registration_enabled === '1'));
  serverAdminState.loadedSmtp = JSON.stringify(smtpFormValues());
  registrationMailHint();
}

/** Without mail delivery every registration would stay unconfirmed; the toggle says so instead of staying silent. */
async function registrationMailHint() {
  const box = G('reg-enabled'),
    hint = G('reg-mail-hint');
  if (!box || !hint) return;
  const d = await api('GET', '/v2/auth/registration-status');
  const none = d?.mail_delivery === false;
  box.disabled = none && !box.checked;
  hint.hidden = !none;
  hint.textContent = none ? tRaw(box.checked ? 'settings.reg_paused' : 'settings.reg_needs_mail') : '';
}

const serverAdminState = viewState(() => ({
  // The server requires the admin password whenever an SMTP value changes; it is only asked for
  // then, not on every save or test.
  loadedSmtp: '',
}));
function smtpFormValues() {
  return {
    smtp_host: G('smtp-host')?.value.trim() || '',
    smtp_port: G('smtp-port')?.value || '587',
    smtp_user: G('smtp-user')?.value.trim() || '',
    smtp_pass: G('smtp-pass')?.value || '',
    smtp_from: G('smtp-from')?.value.trim() || '',
    smtp_secure: G('smtp-secure')?.checked ? '1' : '0',
    smtp_tls_fingerprint: G('smtp-tls-fp')?.value.trim() || '',
    smtp_tls_ca: G('smtp-tls-ca')?.value.trim() || '',
  };
}
/** @returns {Promise<{ success: boolean, error?: string | null } | null>} null: the proof was cancelled */
async function saveSmtp() {
  const values = smtpFormValues();
  // Save unchanged too when the old-exception hint is still showing: only a save clears it.
  const legacy = G('smtp-tls-legacy');
  if (JSON.stringify(values) === serverAdminState.loadedSmtp && (!legacy || legacy.hidden)) return { success: true };
  const d = await withAdminStepUp(proof => api('POST', '/v2/settings', { ...values, ...proof }));
  if (d?.success) {
    serverAdminState.loadedSmtp = JSON.stringify(values);
    if (legacy) legacy.hidden = true;
    registrationMailHint();
  }
  return d;
}

G('btn-test-smtp')?.addEventListener('click', async () => {
  const btn = G('btn-test-smtp');
  const res = G('smtp-test-result');
  const release = buttonBusy(btn);
  // Save first, so the test runs with exactly these values.
  const saved = await saveSmtp();
  if (!saved?.success) {
    release();
    if (saved) showError(saved);
    return;
  }
  const to = G('smtp-test-email')?.value?.trim() || String(loggedInAccount?.email || '');
  const d = await api('POST', '/v2/settings/smtp-test', { to });
  release();
  if (!d) return;
  res.hidden = false;
  res.dataset.state = d.success ? 'ok' : 'error';
  if (d.success) {
    // The mail server's message id helps find the message in its own log.
    res.textContent =
      d.mode === 'console'
        ? tRaw('smtp.console')
        : [d.message || t('smtp.ok'), d.messageId].filter(Boolean).join(' · ');
  } else {
    res.textContent = d.error || tRaw('settings.error');
  }
});

G('btn-sav-smtp')?.addEventListener('click', async () => {
  const d = await saveSmtp();
  if (!d) return;
  if (d.success) reportAtField(G('btn-sav-smtp'));
  else showError(d);
});

async function saveRegEnabled() {
  // The checkbox follows the server: until it answers it still shows the old state.
  const box = G('reg-enabled'),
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

async function loadCacheTtl() {
  try {
    const d = await api('GET', '/v2/admin/cache-ttl');
    if (d.success) {
      const sel = G('mon-cache-ttl');
      if (sel) sel.value = d.ttl || '24';
    }
  } catch (_) {}
  try {
    const dc = await api('GET', '/v2/settings/default-condition');
    if (dc.success) {
      const sel = G('mon-default-condition');
      if (sel) sel.value = dc.condition || 'N';
      // Pre-fill user settings select with effective default (monitoring value for new users)
      const userSel = G('s-default-condition');
      if (userSel && !userSel.dataset.loaded) {
        userSel.value = dc.condition || 'N';
        userSel.dataset.loaded = '1';
      }
    }
  } catch (_) {}
}

/** One value, one save: like every single value, saved right away, confirmed at the field (reportAtField). */
async function saveCacheTtl() {
  const sel = G('mon-cache-ttl');
  const d = await api('POST', '/v2/admin/cache-ttl', { ttl: sel?.value || '24' });
  if (d.success) reportAtField(sel);
  else showError(d);
}

/** Only accounts without an own choice follow; each account's own currency stays (0144). */
async function saveDefaultCurrency() {
  const sel = G('mon-default-currency');
  const d = await withAdminStepUp(proof =>
    api('POST', '/v2/settings', { default_currency: sel?.value || DEFAULT_CURRENCY, ...proof }),
  );
  if (!d) return;
  if (d.success) reportAtField(sel);
  else showError(d);
}

async function saveStandardState() {
  const sel = G('mon-default-condition');
  const d = await api('POST', '/v2/admin/default-condition', { condition: sel?.value || 'N' });
  if (d.success) reportAtField(sel);
  else showError(d);
}

async function loadRateLimitStats() {
  const d = await api('GET', '/v2/admin/cache-stats');
  if (!d.success || !d.rate_limits) return;
  const fmt = (/** @type {import('../../../../frontend-types/contract').RateLimit | null | undefined} */ rl) =>
    rl ? `${rl.count.toLocaleString(locale())} / ${rl.limit.toLocaleString(locale())}` : '—';
  for (const service of /** @type {const} */ (['bricklink', 'rebrickable', 'brickset'])) {
    const rl = d.rate_limits[service];
    if (G('rl-' + service)) G('rl-' + service).textContent = fmt(rl);
    const bar = G('rl-' + service + '-bar');
    if (bar) bar.style.width = rl?.limit ? Math.min(100, (100 * rl.count) / rl.limit) + '%' : '0';
  }
}
/** How old the newest backup is, in days; a week and more says so, none at all names the script.
 * @param {string | null | undefined} at @param {number} [now] */
function backupAge(at, now = Date.now()) {
  if (!at) return tRaw('monitor.backup_none');
  const days = Math.max(0, Math.floor((now - Date.parse(at)) / 86_400_000));
  const age = days === 0 ? tRaw('monitor.backup_today') : tRaw('monitor.backup_days', { n: days });
  return days >= 7 ? tRaw('monitor.backup_stale', { age }) : age;
}

async function loadCacheStats() {
  const d = await api('GET', '/v2/admin/cache-stats');
  if (!d.success) return;
  if (G('cs-prices')) G('cs-prices').textContent = String(d.prices || 0);
  if (G('cs-subsets')) G('cs-subsets').textContent = String(d.subsets || 0);
  if (G('cs-catalog')) G('cs-catalog').textContent = String(d.catalog || 0);
  if (G('cs-backup')) G('cs-backup').textContent = backupAge(d.last_backup_at);
  // After a read error this shows 0; the hint says that it is not a real 0.
  if (d.degraded?.length) toast(tRaw('monitor.degraded', { parts: d.degraded.join(', ') }), 'info');
}
/** App accesses without a request key: REQUEST_PROOF_REQUIRED_FROM ends them on its day. */
async function loadRequestBinding() {
  const d = await api('GET', '/v2/admin/request-binding');
  if (!d.success || typeof d.unbound_families !== 'number' || !G('cs-unbound')) return;
  const n = d.unbound_families.toLocaleString(locale());
  G('cs-unbound').textContent = d.required_from
    ? tRaw('monitor.unbound_due', { n, day: d.required_from })
    : tRaw('monitor.unbound_never', { n });
}
async function loadApiLimits() {
  const d = await api('GET', '/v2/admin/api-limits');
  if (!d.success) return;
  G('lim-rb').value = String(d.limits.rebrickable);
  G('lim-bl').value = String(d.limits.bricklink);
  G('lim-bs').value = String(d.limits.brickset);
}

/**
 * All fields empty says "removed", not "saved", which sounded as if a key remained.
 * @param {Record<string, string>} values @param {'bricklink'|'rebrickable'|'brickset'} service @param {string} limitId @param {string} button
 */
async function saveApiCredential(values, service, limitId, button) {
  const d = await withAdminStepUp(proof => api('POST', '/v2/settings', { ...values, ...proof }));
  if (!d) return;
  if (!d.success) {
    showError(null);
    return;
  }
  await api('PUT', '/v2/admin/api-limits', { [service]: parseInt(G(limitId).value, 10) });
  const empty = Object.values(values).every(w => !String(w).trim());
  reportAtField(G(button), empty ? tRaw('settings.access_removed') : undefined);
  loadRateLimitStats();
}
G('btn-sav-bl').onclick = () =>
  saveApiCredential(
    {
      bricklink_consumer_key: G('bl-ck').value,
      bricklink_consumer_secret: G('bl-cs').value,
      bricklink_token: G('bl-tok').value,
      bricklink_token_secret: G('bl-ts').value,
    },
    'bricklink',
    'lim-bl',
    'btn-sav-bl',
  );
G('btn-sav-rb').onclick = () =>
  saveApiCredential({ rebrickable_api_key: G('rb-key').value }, 'rebrickable', 'lim-rb', 'btn-sav-rb');
G('btn-sav-bs').onclick = () =>
  saveApiCredential({ brickset_api_key: G('bs-key').value }, 'brickset', 'lim-bs', 'btn-sav-bs');
/** Saved right away like the other single values, confirmed at the field. */
async function saveAppDesign() {
  const theme = G('mon-app-theme')?.value || 'classic';
  const d = await api('POST', '/v2/settings/admin/theme', { theme });
  // What is applied is what holds for THIS account — an own theme stays.
  if (d.success) {
    const w = await api('GET', '/v2/settings/theme');
    if (w.success) {
      applyTheme(w.theme);
      if (settingsSnapshot) settingsSnapshot.app_theme = w.theme;
    }
  }
  if (d.success) reportAtField(G('mon-app-theme'));
  else showError(null);
}
G('btn-clr').onclick = async () => {
  await api('POST', '/v2/admin/cache-clear');
  toast(tRaw('settings.cache_cleared'), 'info');
  loadCacheStats();
  emit('financesLoad');
};
/**
 * Before clearing, this shows what is lost and what a fresh fetch costs — with today's numbers.
 * @param {boolean} all
 */
async function clearCache(all) {
  const row = await api('GET', '/v2/admin/cache-stats');
  // Without numbers (fetch failed, `degraded` with placeholder zeros) a text with no number: "Clearing
  // 0 prices" would wrongly promise that nothing is lost.
  const known = !!row?.success && typeof row.prices === 'number' && !row.degraded?.includes('cache');
  const n = { p: row?.prices || 0, s: row?.subsets || 0, c: row?.catalog || 0 };
  const title = tRaw(all ? 'settings.all_cache.confirm_title' : 'settings.cache_prices.confirm_title');
  const text = known
    ? tRaw(all ? 'settings.all_cache.confirm_text' : 'settings.cache_prices.confirm_text', n)
    : tRaw(
        all ? 'settings.all_cache.confirm_text_without_number' : 'settings.cache_prices.confirm_text_without_number',
      );
  if (!(await confirmDelete(title, text, 'delete', { button: 'confirm.btn.empty', kind: 'bd' }))) return;
  const d = await api('POST', '/v2/admin/cache-clear', all ? { all: true } : {});
  if (!d?.success) {
    showError(d);
    return;
  }
  toast(tRaw(all ? 'settings.all_cache.cleared' : 'settings.cache_cleared'), 'success');
  loadCacheStats();
}
G('btn-clr-prices').onclick = () => clearCache(false);
G('btn-clr-all-cache').onclick = () => clearCache(true);
const ONCE_KEY = 'bim_settings_section';
/** Section element ↔ its path in the address; bookmarked, so the paths keep their words. */
/** @type {Record<string, string>} */
const SECTION_PATHS = {
  'settings-design': 'erscheinungsbild',
  'settings-bl': 'bricklink',
  'settings-rb': 'rebrickable',
  'settings-bs': 'brickset',
  usermgmt: 'benutzer',
  'settings-smtp': 'e-mail',
  'settings-background': 'hintergrund',
  'settings-config': 'konfiguration',
};
/**
 * One section at a time, remembered per browser so a reload stays there.
 * @param {string|null} id section; unknown or empty means the first
 * @param {Event} [ev] the link click; it then does not jump
 */
function settingsSection(id, ev) {
  ev?.preventDefault();
  const grid = G('global-settings-grid');
  if (!grid) return;
  const sections = [...grid.querySelectorAll(':scope > .ssec')];
  const target = sections.find(a => a.id === id) || sections[0];
  if (!target) return;
  for (const a of sections) a.classList.toggle('settings-active', a === target);
  for (const l of grid.querySelectorAll('.settings-nav a')) {
    if (l.getAttribute('data-arg') === target.id) l.setAttribute('aria-current', 'page');
    else l.removeAttribute('aria-current');
  }
  stored.set(ONCE_KEY, target.id);
  reportSection(SECTION_PATHS[target.id] ?? '', !!ev);
}
settingsSection(stored.get(ONCE_KEY));

/** The section an address names (`#/verwaltung/e-mail`); an unknown path changes nothing. @param {string} path */
function settingsPath(path) {
  const id = Object.keys(SECTION_PATHS).find(i => SECTION_PATHS[i] === path);
  if (id) settingsSection(id);
}

/** @type {Record<'rebrickable' | 'bricklink', [string, string]>} section and first field */
const SOURCE_SECTION = { rebrickable: ['settings-rb', 'rb-key'], bricklink: ['settings-bl', 'bl-ck'] };

/** A source's credentials, its first field focused: the key banner and the price hints jump here. @param {'rebrickable' | 'bricklink'} source */
function sourceSettings(source) {
  const [section, field] = SOURCE_SECTION[source];
  settingsSection(section);
  reportSection(SECTION_PATHS[section] ?? '', true);
  G(field)?.focus();
}

/** Checks the stored credential, like the setup wizard — also later, without reopening it.
 * @this {HTMLButtonElement} @param {string} source */
async function checkSettingsSource(source) {
  const status = G('check-' + source);
  if (!status) return;
  const release = buttonBusy(this);
  status.className = 'source-status';
  status.textContent = tRaw('settings.access_running');
  const d = await api('POST', '/v2/settings/test-source', { source: source });
  release();
  const { reason } = d?.success ? { reason: '' } : d?.code ? { reason: d.error } : clearerReason(d);
  status.classList.add(d?.success ? 'source-ok' : 'source-error');
  setHtml(
    status,
    html`${ico(d?.success ? 'ok' : 'error')}<span>${d?.success ? tRaw('setup.test_ok') : reason || tRaw('setup.test_failed')}</span>`,
  );
}

registerTarget({ settingsPath, sourceSettings });

registerView('settings', {
  open: () => {
    if (loggedInAccount?.isAdmin) {
      loadApiLimits();
      loadCacheTtl();
      loadSchedules();
    }
  },
});
registerView('monitor', {
  open: () => {
    loadMonitor();
    loadCacheStats();
    loadRateLimitStats();
    loadRequestBinding();
  },
  reload: () => {
    loadMonitor();
    loadCacheStats();
  },
  leave: stopMonitor,
});

registerActions({
  checkSettingsSource,
  saveAppDesign,
  saveCacheTtl,
  saveStandardState,
  saveDefaultCurrency,
  settingsSection,
  saveRegEnabled,
});

// Loaded on demand (admin-entry.js): a login and settings that came before the part count as well.
// Last, because applying reaches the module state declared above.
applyAccess();
if (settingsSnapshot) applyServerSettings(settingsSnapshot);
