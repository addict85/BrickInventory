import { stored, tabStored } from '../core/storage.js';
import { LANG, applyLang, tRaw } from '../../i18n.js';
import { settingsSnapshot, loggedInAccount } from '../core/state.js';
import { subscribe } from '../core/events.js';
import { registerActions } from '../core/registry.js';
import { viewReady } from '../core/on-demand.js';
import { jumpTo } from '../core/targets.js';
import { G, queryOne } from '../generic/dom.js';
import { api } from '../generic/api.js';
import { reportTo } from '../generic/error-capture.js';

// What is attached to the logged-in account: language, theme, name in the header bar, hint about the missing
// Rebrickable key.

// ── Hint "Rebrickable key missing" ──────────────────────────────────────────
/** Once dismissed, the banner stays away, per account and device: on the phone it cost a sixteenth of
 * the first screen, and the missing key is shown in the settings and the setup wizard anyway. */
const rbHintKey = () => `bim_rb_hint_dismissed:${loggedInAccount?.id ?? ''}`;

/** Not above the setup wizard: it asks for exactly this key.
 * If it is closed with "later", the banner comes (setup.js). */
export function showRbHint() {
  const band = G('rb-hint');
  if (!band || !loggedInAccount?.isAdmin || G('setup-modal')?.classList.contains('open')) return;
  let show = !String(settingsSnapshot?.rebrickable_api_key || '').trim();
  show &&= !stored.get(rbHintKey());
  if (show) stored.set('bim_rb_band', '1');
  else stored.remove('bim_rb_band');
  if (show) band.hidden = false;
}

export function hideRbHint() {
  const b = G('rb-hint');
  if (b) b.hidden = true;
}

/** Server administration at one source's credentials. The tab comes with the admin part, which may
 * still be loading; only it knows its sections and fields. @param {'rebrickable' | 'bricklink'} source */
function openSourceSettings(source) {
  queryOne('.ntab[data-tab="settings"]')?.click();
  viewReady('settings').then(() => jumpTo('sourceSettings', source), reportTo('account'));
}

function openRbHint() {
  hideRbHint();
  openSourceSettings('rebrickable');
}

const openBricklinkSettings = () => openSourceSettings('bricklink');

/** Dismissing applies permanently for this account; the focus goes to the page content instead of nowhere. */
function dismissRbHint() {
  hideRbHint();
  stored.set(rbHintKey(), '1');
  stored.remove('bim_rb_band');
  G('content')?.focus({ preventScroll: true });
}

// ── LANGUAGE HELPERS ────────────────────────────────────────────────────────
/** @param {string} lang */
function setLang(lang) {
  applyLang(lang, true);
  _updateLangSelect();
}

export function _updateLangSelect() {
  const sel = /** @type {HTMLSelectElement | null} */ (document.getElementById('lang-select'));
  if (sel) sel.value = LANG;
}

// Passes the theme on to theme-boot.js, which already applies it in the <head> and keeps the cache: that way
// a change takes effect immediately and on the next load without flashing.
/**
 * @param {string} theme
 */
export function applyTheme(theme) {
  // No own list of valid themes: the old one knew two of six, and the newer ones only took effect after
  // reloading. Valid is what theme-boot.js knows; without this script nothing is set.
  if (typeof window.__bimApplyTheme !== 'function') return null;
  return window.__bimApplyTheme(theme);
}

export async function initDefaultCondition() {
  try {
    // The user's effective default (user override → global → 'N'), so that the capture forms prefill the
    // condition chosen in the settings; read where the app reads it.
    const d = await api('GET', '/v2/settings');
    const condition = d?.success ? d.settings?.effective_condition : undefined;
    if (condition) {
      ['add-condition', 'ap-condition', 'af-condition'].forEach(id => {
        const el = G(id);
        if (el) el.value = condition;
      });
    }
  } catch {}
}

/**
 * The name in the header bar, for admins with "(Admin)" instead of a badge of its own. A function, because
 * login and profile write it and a second version once went nowhere.
 */
export function showUsernames() {
  const el = G('ubadge');
  if (!el || !loggedInAccount) return;
  // "admin (Administrator)" says the same thing twice: "admin" is the common short form of the role
  // and the name of the start account.
  const name = loggedInAccount.username.toLocaleLowerCase();
  const duplicate = name === 'admin' || name === tRaw('users.admin_badge').toLocaleLowerCase();
  el.textContent =
    loggedInAccount.isAdmin && !duplicate
      ? `${loggedInAccount.username} (${tRaw('users.admin_badge')})`
      : loggedInAccount.username;
}

const SECTION_KEY = 'bim_account_section';

/**
 * The account's chosen section. On a narrow screen (mobile.css) only it shows: with all seven below each
 * other the page was 3000 px long and the bar cut off its last tabs. Wider, every section stays visible and
 * the bar only jumps. Kept for this tab, so a reload stays in the section. @param {string | null} id
 */
function chooseAccountSection(id) {
  const tab = G('tab-profile');
  if (!tab) return;
  const parts = /** @type {HTMLElement[]} */ ([...tab.querySelectorAll('[data-account-section]')]);
  const current = parts.find(p => p.dataset.accountSection === id)?.dataset.accountSection;
  const chosen = current ?? parts[0]?.dataset.accountSection ?? '';
  for (const p of parts) p.classList.toggle('account-current', p.dataset.accountSection === chosen);
  for (const l of tab.querySelectorAll('.account-nav a')) {
    if (l.getAttribute('data-arg') === chosen) l.setAttribute('aria-current', 'true');
    else l.removeAttribute('aria-current');
  }
  tab.dataset.section = chosen;
  tabStored.set(SECTION_KEY, chosen);
}
chooseAccountSection(tabStored.get(SECTION_KEY));

/**
 * Jump bar in the account (and the background jobs): the link shows its section, scrolls there and gives
 * the heading the focus, so that keyboard and screen reader continue there. No hash: that belongs to the router.
 * @param {string} id @param {Event} [ev]
 */
function jumpToAccount(id, ev) {
  ev?.preventDefault();
  const target = G(id);
  if (!target) return;
  if (target.closest('#tab-profile')) chooseAccountSection(id);
  (target.closest('.ssec') ?? target).scrollIntoView({ block: 'start' });
  target.focus({ preventScroll: true });
}

/** A section of the account from elsewhere (the devices from the app page). @param {string} id */
export function openAccountSection(id) {
  jumpTo('view', 'profile');
  jumpToAccount(id);
}

/** @this {HTMLSelectElement} */
function setLangFromEl() {
  setLang(this.value);
}
/** Appearance per device — the logic lives in theme-boot.js. @this {HTMLSelectElement} */
function setDark() {
  window.__bimDark?.(this.value);
}

registerActions({
  setLangFromEl,
  setDark,
  jumpToAccount,
  openRbHint,
  openBricklinkSettings,
  dismissRbHint,
});

// Save the chosen language on the account (i18n.js reports the change). Whatever the code writes at runtime
// (account label "Name (Admin)") is updated.
subscribe('languageChanged', ({ language, save }) => {
  if (loggedInAccount) showUsernames();
  if (save) api('PUT', '/v2/settings', { language: language });
});
