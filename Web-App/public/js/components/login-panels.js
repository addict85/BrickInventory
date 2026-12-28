// The panels of the login mask (login, register, forgot password, forced change, forced second
// factor) and what decides which login methods it offers. session.js runs the login itself.
import { stored, tabStored } from '../core/storage.js';
import { emit, subscribe } from '../core/events.js';
import { LANG, tText, translateWithin } from '../../i18n.js';
import { api, emptyCache } from '../generic/api.js';
import { byId, buttonBusy, operatorNote, setHtml } from '../generic/dom.js';
import { formError, passwordRuleText } from '../generic/form.js';
import { loggedInAccount } from '../core/state.js';
import { setGallerySets } from '../core/state-store.js';
import { removeStartupScaffold } from './start-box.js';
import { loadPart } from '../core/on-demand.js';
import { jumpTo } from '../core/targets.js';
import { viewState } from '../core/view-state.js';
import { registerActions } from '../core/registry.js';
import { reportTo } from '../generic/error-capture.js';

const parkState = viewState(() => ({
  /** The login screen while the app is open, and the comment that holds its place. @type {{ screen: HTMLElement, mark: Comment } | null} */
  parked: /** @type {{ screen: HTMLElement, mark: Comment } | null} */ (null),
}));

/** After a login the form leaves the page (its 170 elements weigh on every later change); a comment keeps
 * its place. */
export function parkLoginScreen() {
  const screen = byId('login-screen');
  if (!screen || parkState.parked) return;
  screen.hidden = true;
  const mark = document.createComment('login-screen');
  screen.replaceWith(mark);
  parkState.parked = { screen, mark };
}

/** The login screen, back in its place if a login had parked it. */
export function loginScreen() {
  const parked = parkState.parked;
  if (parked) {
    parked.mark.replaceWith(parked.screen);
    parkState.parked = null;
    // Off the page it missed every language switch of the session.
    translateWithin(parked.screen);
  }
  return byId('login-screen');
}

/** The window title names the open panel. @param {Element | null} panel */
function titleFromPanel(panel) {
  const title = panel?.querySelector('h1')?.textContent?.trim();
  if (title) document.title = `${title} – BrickInventory`;
}

// The page's language may arrive after the panel opened (its file still loading while the session check
// answered): the heading is translated then, and the window title follows it.
subscribe('languageChanged', () => {
  if (byId('login-screen')?.hidden !== false || byId('app')?.hidden === false) return;
  titleFromPanel(document.querySelector('#login-screen [id^="panel-"]:not([hidden])'));
});

/**
 * @param {string} name
 * @param {boolean} [focus] after a switch link, which disappears; otherwise focus falls to BODY
 */
export function showPanel(name, focus = false) {
  ['login', 'register', 'forgot', 'reset', 'verify', 'maillink', 'required-change', 'second-factor-required'].forEach(
    p => {
      const el = byId('panel-' + p);
      if (el) el.hidden = p !== name;
    },
  );
  const panel = byId('panel-' + name);
  titleFromPanel(panel);
  if (!focus || !panel) return;
  const field = [...panel.querySelectorAll('input:not([type="hidden"]):not([disabled])')].find(
    e => !e.closest('[hidden]'),
  );
  if (field instanceof HTMLElement) field.focus();
}

// With the start password the server only allows the change (403 password_change_required); the application would
// otherwise come up with nothing but errors.

export function showRequiredSwitch() {
  loginScreen().hidden = false;
  removeStartupScaffold();
  byId('app').hidden = true;
  showPanel('required-change');
  // Only the first administrator's start password lives in a file; anyone else got theirs from an admin.
  const hint = byId('required-hint');
  hint.dataset.i18n = loggedInAccount?.isAdmin ? 'required.hint_admin' : 'required.hint';
  hint.textContent = tText(hint.dataset.i18n);
  byId('lp').value = '';
  byId('required-new').focus();
}
// Admin without a second factor: the server only allows its setup (403 second_factor_mandatory);
// js/views/profile/second-factor.js draws it into the field.
export function showSecondRequired() {
  loginScreen().hidden = false;
  removeStartupScaffold();
  byId('app').hidden = true;
  showPanel('second-factor-required');
  document.dispatchEvent(new CustomEvent('second-factor-required'));
}
byId('link-register')?.addEventListener('click', e => {
  e.preventDefault();
  showPanel('register', true);
  const rl = byId('reg-lang');
  if (rl && [...rl.options].some(o => o.value === LANG)) rl.value = LANG;
});
byId('link-forgot')?.addEventListener('click', e => {
  e.preventDefault();
  showPanel('forgot', true);
});
byId('link-to-login')?.addEventListener('click', e => {
  e.preventDefault();
  showPanel('login', true);
});
byId('link-forgot-to-login')?.addEventListener('click', e => {
  e.preventDefault();
  showPanel('login', true);
});

byId('btn-register')?.addEventListener('click', async () => {
  const u = byId('reg-user').value.trim(),
    e = byId('reg-email').value.trim();
  const p = byId('reg-pass').value,
    p2 = byId('reg-pass2').value;
  const err = byId('reg-err');
  formError(err, '');
  if (!u || !e || !p) {
    formError(
      err,
      tText('register.req_fields'),
      [!u && 'reg-user', !e && 'reg-email', !p && 'reg-pass'].filter(x => typeof x === 'string'),
    );
    return;
  }
  // Too short BEFORE unequal, in the same order as the app (LoginScreen.kt).
  const rule = passwordRuleText(p);
  if (rule) {
    formError(err, rule, ['reg-pass']);
    return;
  }
  if (p !== p2) {
    formError(err, tText('settings.password.mismatch'), ['reg-pass2']);
    return;
  }
  const btn = byId('btn-register');
  const free = buttonBusy(btn);
  const d = await api('POST', '/v2/auth/register', {
    username: u,
    email: e,
    first_name: byId('reg-first').value.trim() || null,
    last_name: byId('reg-last').value.trim() || null,
    password: p,
    language: byId('reg-lang')?.value || LANG || 'de',
  });
  free();
  if (d.success) {
    byId('reg-form').hidden = true;
    byId('reg-success').hidden = false;
    byId('reg-success').textContent = tText(d.email_sent === false ? 'register.not_sent' : 'register.sent');
  } else {
    formError(err, d.error || tText('settings.error'));
  }
});

byId('btn-forgot')?.addEventListener('click', async () => {
  const email = byId('forgot-email').value.trim();
  const err = byId('forgot-err');
  formError(err, '');
  if (!email) {
    formError(err, tText('register.email_required'), ['forgot-email']);
    return;
  }
  const btn = byId('btn-forgot');
  const free = buttonBusy(btn);
  const d = await api('POST', '/v2/auth/forgot-password', { email });
  free();
  if (d && d.success === false) {
    formError(err, d.error || tText('common.network_error'), ['forgot-email']);
    return;
  }
  byId('forgot-form').hidden = true;
  byId('forgot-success').hidden = false;
  byId('forgot-success').textContent = d.message || tText('reset.link_sent');
});
/** Once a code let someone in on this device, its field stands open from the start. That names no account. */
const CODE_USED = 'loginWithCode';
export const codeUsedHere = () => stored.get(CODE_USED) === '1';
export const rememberCodeUsed = () => stored.set(CODE_USED, '1');

/**
 * The code row offers "Passkey statt Code verwenden" itself; a second passkey button below the form
 * would be two passkey choices side by side. The attribute keeps #btn-passkey's own hidden state.
 * @param {boolean} shown
 */
export function showCodeRow(shown) {
  byId('lc-row').hidden = !shown;
  byId('btn-passkey')?.toggleAttribute('data-code-asked', shown);
  byId('lc-open').hidden = shown;
}

/**
 * @param {{ expired?: boolean, hint?: string, adminHint?: string | null }} [o] expired: the name stays, so that
 *   one can log in again right away; password and code never — otherwise a press on "log in"
 *   would be enough for the next person at the device.
 */
export function showLogin(o = {}) {
  const screen = loginScreen();
  byId('lp').value = '';
  byId('lc').value = '';
  showCodeRow(codeUsedHere());
  // A shown password does not stay visible for the next login.
  if (byId('lp').type !== 'password') {
    byId('lp').type = 'password';
    const k = document.querySelector('[data-click="toggleSecret"][data-arg="lp"]');
    k?.setAttribute('aria-pressed', 'false');
    k?.querySelector('use')?.setAttribute('href', '#i-eye');
  }
  if (!o.expired) byId('lu').value = '';
  const hint = byId('login-hint');
  if (hint) {
    hint.hidden = !o.expired;
    setHtml(hint, o.expired ? operatorNote(o.hint || tText('auth.session_expired'), o.adminHint) : '');
  }
  formError(byId('lerr'), '');
  tabStored.remove('webToken');
  emptyCache();
  // Clear sensitive data from all tabs before hiding. Only clear the chart, not its section: it
  // carries header and period choice, which would otherwise be missing after the next login.
  ['fin-tbl', 'portfolio-chart', 'portfolio-pnl', 'gallery-grid', 'parts-main', 'monitor-content'].forEach(id => {
    const el = byId(id);
    if (el) el.replaceChildren();
  });
  setGallerySets([]);
  emit('loggedOut');
  screen.hidden = false;
  removeStartupScaffold();
  byId('app').hidden = true;
  showPanel('login');
  checkRegistrationEnabled();
}
const loginPanelsState = viewState(() => ({
  /** Counter of the queries for the login methods. Logout and expired session
   * both ask; if the older answer arrives last, it no longer counts. */
  loginMethodsRun: 0,
}));
export async function checkRegistrationEnabled() {
  // The same occasion as the login methods: whoever shows the login page should know whether the
  // initial setup is still open — at startup as after logout.
  setupCheckButton();
  const run = ++loginPanelsState.loginMethodsRun;
  // Only stands again once the most recent answer is entered (browser tests wait for it).
  delete byId('login-screen').dataset.loginMethods;
  try {
    const d = await api('GET', '/v2/auth/registration-status');
    if (run !== loginPanelsState.loginMethodsRun || d.success === false) return;
    const wrap = byId('link-register-wrap');
    if (wrap) wrap.hidden = !d.enabled;
    // Only offer methods the server supports; if the information is missing (older server), everything stays as it was.
    if (d.passkey === false && byId('btn-passkey')) byId('btn-passkey').hidden = true;
    if (byId('link-forgot')) byId('link-forgot').hidden = d.forgot_password === false;
    if (byId('forgot-admin')) byId('forgot-admin').hidden = d.forgot_password !== false;
    byId('login-screen').dataset.loginMethods = 'loaded';
  } catch (_) {}
}

/** The button belongs to the initial setup: once Rebrickable or BrickLink is configured, it
 * disappears. Without a response it stays visible — in that case the check itself is what helps. */
async function setupCheckButton() {
  const button = byId('btn-setup-check');
  if (!button) return;
  const d = await api('GET', '/v2/setup/state');
  button.hidden = !!(d?.success && d.configured === true);
  const hint = byId('setup-check-hint');
  if (hint) hint.hidden = button.hidden;
}

/** The status dialog comes with the setup part, which only loads when someone asks for it. */
function checkSetup() {
  loadPart('setup').then(() => jumpTo('setupStatus'), reportTo('login'));
}

registerActions({ checkSetup });
