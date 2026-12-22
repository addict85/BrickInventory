// Login, logout and building the app afterwards. At the top of the import graph: it may start or clear
// every view; the API wrapper only reports a session end as an event.
import { stored, tabStored } from '../../core/storage.js';
import { registerActions } from '../../core/registry.js';
import { html } from '../../core/escaping.js';
import { subscribe, emit } from '../../core/events.js';
import { resetScopeModes } from '../../components/account-filter.js';
import { LANG, applyLang, tRaw } from '../../../i18n.js';
import { api, apiRaw } from '../../generic/api.js';
import { G, buttonBusy, setHtml } from '../../generic/dom.js';
import { fieldError, formError, passwordRuleText, toggleSecret } from '../../generic/form.js';
import { toast } from '../../generic/messages.js';
import { withStepUp } from '../../generic/confirm-prompt.js';
import { acceptMailLink, openMailLink } from '../../components/mail-link.js';
import { loggedInAccount } from '../../core/state.js';
import { setAccount } from '../../core/state-store.js';
import { bindGlobalErrorHandlers, background } from '../../generic/error-capture.js';
import {
  checkSession,
  sessionUnresolved,
  removeStartupScaffold,
  waitForStartup,
  showOffline,
} from '../../components/start-box.js';
import { initScrollbar } from '../../generic/scrollbar.js';
import {
  loginScreen,
  checkRegistrationEnabled,
  showCodeRow,
  showLogin,
  showPanel,
  showRequiredSwitch,
  showSecondRequired,
} from '../../components/login-panels.js';
import { jumpTo } from '../../core/targets.js';
import { viewState } from '../../core/view-state.js';
import { clearOfflineData } from '../../generic/offline-data.js';

/** Starts the application. Called exclusively from js/main.js, after all modules have been evaluated. */
export function startApp() {
  bindGlobalErrorHandlers();
  emit('appStart');
  // Own scroll bar; the browser's one is hidden via CSS.
  initScrollbar();
  checkAuth();
}

subscribe('passwordChangeRequired', () => showRequiredSwitch());
subscribe('secondFactorRequired', () => showSecondRequired());

const sessionState = viewState(() => ({
  /** Another account logging in reloads the page, so nothing of the previous one reaches it. */
  previousAccount: /** @type {number | null} */ (null),
  /** Time of the last login via the form (for the case above). */
  signedInUm: 0,
  /** The server has confirmed that it set the cookie (cookie_missing: false); then a 401 is real. */
  cookieSet: false,
  /** @type {string | null} */
  resetToken: null,
  /** @type {string | null} */
  verifyToken: null,
  verifySignedIn: false,
  /**
   * When logged in the page leads back into the collection; if nothing is waiting, "confirm" is no longer the
   * suggested step.
   * @type {string | null}
   */
  verifyEmail: null,
}));
/** A 401 goes back to the login with "session expired" instead of a hint per click, as in the app. */
subscribe('sessionEnded', path => {
  if (path.startsWith('/v2/auth/me') || path.startsWith('/v2/auth/login')) return;
  if (!loggedInAccount) return; // was never logged in — nothing to end
  sessionState.previousAccount = loggedInAccount.id;
  const wasAdmin = loggedInAccount.isAdmin;
  setAccount(null);
  background(clearOfflineData(), 'session:clearOfflineData');
  // No session right after login without HTTPS means the Secure cookie is missing, not an expiry.
  const withoutCookie = Date.now() - sessionState.signedInUm < 60_000 && !sessionState.cookieSet && withoutHttps();
  showLogin({ expired: true, ...(withoutCookie ? cookieMissingHint(wasAdmin) : {}) });
});
/** Only an administrator can change the server's cookie setting; everyone else is sent to them.
 * @param {boolean | undefined} admin */
const cookieMissingHint = admin => ({
  hint: tRaw('auth.cookie_missing'),
  adminHint: admin ? tRaw('auth.cookie_missing_admin') : null,
});
/** http://localhost counts as a secure context for the browser, but carries no Secure cookie from the server. */
const withoutHttps = () => window.isSecureContext === false || location.protocol === 'http:';
// The operator's part (COOKIE_SECURE) only when the cookie is really missing.
const _withoutHttpsHint = G('login-without-https');
if (_withoutHttpsHint) _withoutHttpsHint.hidden = !withoutHttps();

function requiredLogout() {
  G('btn-logout')?.click();
}
/** The app's code follows only now (main.js registers it as a part): the login page stays small. */
function openApp() {
  if (loggedInAccount?.mustChangePassword) showRequiredSwitch();
  else if (loggedInAccount?.secondFactorRequired) showSecondRequired();
  else Promise.resolve(jumpTo('showApp')).catch(appNotLoaded);
}
/** Without its code the app cannot open; the login page says so instead of standing still. @param {unknown} e */
function appNotLoaded(e) {
  console.warn('[session] app not loaded:', e);
  showOffline(true);
}
G('btn-required')?.addEventListener('click', async () => {
  const newValue = G('required-new').value,
    err = G('required-err');
  formError(err, '');
  const rule = passwordRuleText(newValue);
  if (rule) return formError(err, rule, ['required-new']);
  if (newValue !== G('required-repeat').value)
    return formError(err, tRaw('settings.password.mismatch'), ['required-repeat']);
  const d = await withStepUp(
    proof => api('POST', '/v2/auth/change-password', { newPassword: newValue, ...proof }),
    'current',
  );
  // No answer means the step-up dialog was cancelled: nothing to show.
  if (d?.success) location.reload();
  else if (d) formError(err, d.error || tRaw('settings.error'), ['required-new']);
});

// The mail's token is in the fragment (#token=), which no browser sends: in no log, no referer.
(() => {
  const params = new URLSearchParams(location.search);
  const token = new URLSearchParams(location.hash.slice(1)).get('token') || params.get('token');
  // The link from the mail confirms nothing by itself; only the button (POST) does.
  if (token && location.pathname === '/verify') {
    sessionState.verifyToken = token;
    showPanel('verify');
  } else if (token && (location.pathname.includes('reset-password') || params.get('type') === 'reset')) {
    sessionState.resetToken = token;
    showPanel('reset');
  } else if (token && acceptMailLink(token, location.pathname)) showPanel('maillink');
  if (token) history.replaceState({}, '', location.pathname);
})();
// Another link in the same tab only changes the fragment: reload, otherwise the old token would stay.
addEventListener('hashchange', () => /[#&]token=/.test(location.hash) && location.reload());

G('btn-verify')?.addEventListener('click', async () => {
  const err = G('verify-err'),
    btn = G('btn-verify');
  formError(err, '');
  btn.disabled = true;
  const d = await api('POST', '/v2/auth/confirm-email', { token: sessionState.verifyToken });
  btn.disabled = false;
  if (!d.success) {
    formError(err, d.error || tRaw('settings.error'));
    return;
  }
  sessionState.verifyToken = null;
  if (sessionState.verifySignedIn) {
    await confirmedSignedIn();
    return;
  }
  history.replaceState({}, '', '/');
  showPanel('login');
  const m = G('verified-msg');
  if (m) m.hidden = false;
});
G('link-verify-to-login')?.addEventListener('click', e => {
  e.preventDefault();
  if (sessionState.verifySignedIn) {
    location.replace('/');
    return;
  }
  sessionState.verifyToken = null;
  showPanel('login');
});

G('btn-reset')?.addEventListener('click', async () => {
  const p = G('reset-pass').value,
    p2 = G('reset-pass2').value;
  const err = G('reset-err');
  formError(err, '');
  if (!p || p !== p2) {
    formError(err, tRaw('settings.password.mismatch'), [p ? 'reset-pass2' : 'reset-pass']);
    return;
  }
  const rule = passwordRuleText(p);
  if (rule) {
    formError(err, rule, ['reset-pass']);
    return;
  }
  if (!sessionState.resetToken) {
    formError(err, tRaw('reset.invalid_token'));
    return;
  }
  const btn = G('btn-reset');
  btn.disabled = true;
  btn.textContent = tRaw('reset.saving');
  const d = await api('POST', '/v2/auth/reset-password', { token: sessionState.resetToken, password: p });
  btn.disabled = false;
  btn.textContent = tRaw('reset.button');
  if (d.success) {
    G('reset-form').hidden = true;
    G('reset-success').hidden = false;
    G('reset-success').textContent = tRaw('reset.done');
    setTimeout(() => showPanel('login'), 2000);
  } else {
    formError(err, d.error || tRaw('settings.error'));
  }
});

// ── AUTH ──────────────────────────────────────────────

async function checkAuth() {
  // The language applies before login, so login and startup screens are translated.
  applyLang(LANG, false);
  await waitForStartup();
  const { d, waitSec } = await checkSession();
  // A late "no" must not bring back the mask after a login in the meantime.
  if (loggedInAccount) return;
  // Only "not logged in" leads to the mask; throttling or errors say nothing about the session.
  if (d.status === 401) d.loggedIn = false;
  if (typeof d.loggedIn !== 'boolean') {
    sessionUnresolved(d, waitSec, checkAuth);
    return;
  }
  showOffline(false);
  // Even when logged in, a new address is confirmed first, then the application opens.
  sessionState.verifySignedIn = !!d.loggedIn;
  if (sessionState.verifyToken) showConfirmationTarget(!!d.loggedIn);
  // Logged in means: `user` is there; the contract leaves it optional because /auth/me also answers when logged out.
  if (d.loggedIn && !sessionState.verifyToken && !openMailLink()) {
    setAccount(
      /** @type {import('../../core/state.js').Account} */ ({
        ...d,
        ...(d.user || {}),
        isAdmin: d.user?.is_admin === true,
      }),
    );
    openApp();
  } else {
    loginScreen().hidden = false;
    removeStartupScaffold();
    G('app').hidden = true;
    // Don't override reset/verified panels that were already set from URL params
    if (
      !sessionState.resetToken &&
      !sessionState.verifyToken &&
      !openMailLink() &&
      G('verified-msg')?.hidden !== false
    ) {
      showPanel('login');
    }
    checkRegistrationEnabled();
  }
}
/**
 * Whose address the link confirms, said against the signed-in account.
 * @param {string} account @param {{ username: string, new_email?: string | null } | null | undefined} u
 */
function confirmationTarget(account, u) {
  if (u && u.username !== account) return tRaw('verify.foreign_account', { account, me: u.username });
  if (u?.new_email) return tRaw('verify.pending', { email: u.new_email, account: u.username });
  return tRaw('verify.account', { account });
}

/**
 * Before redeeming, the server names the link's account, and the button names it once more: whoever opens the
 * one of a foreign account from two identical mails sees its name before confirming its address.
 * @param {boolean} loggedIn
 */
async function showConfirmationTarget(loggedIn) {
  const el = G('verify-target'),
    btn = G('btn-verify');
  if (!el || !btn) return;
  btn.disabled = true;
  const v = await api('POST', '/v2/auth/confirm-email/preview', { token: sessionState.verifyToken });
  const p = loggedIn ? await api('GET', '/v2/auth/profile') : null;
  const u = p?.success ? p.user : null;
  if (!v?.success) {
    formError(G('verify-err'), v?.error || tRaw('settings.error'));
    // When logged in still say what is waiting for the own account; the link cannot be confirmed.
    if (u) {
      el.textContent = u.new_email
        ? tRaw('verify.pending', { email: u.new_email, account: u.username })
        : tRaw('verify.nothing_pending', { account: u.username });
      confirmationSignedIn(u.new_email);
    }
    return;
  }
  el.textContent = confirmationTarget(v.username, u);
  btn.removeAttribute('data-i18n');
  btn.textContent = tRaw('verify.button_account', { account: v.username });
  btn.disabled = false;
  if (u) confirmationSignedIn(u.new_email);
}
/**
 * @param {string | null | undefined} email
 */
function confirmationSignedIn(email) {
  sessionState.verifyEmail = email || null;
  const back = G('link-verify-to-login');
  if (back) {
    back.textContent = tRaw('verify.to_collection');
    back.removeAttribute('data-i18n');
  }
  G('btn-verify')?.classList.toggle('bp', !!email);
  G('btn-verify')?.classList.toggle('bs', !email);
}
/** Into the app without reloading, so that the feedback stays. */
async function confirmedSignedIn() {
  history.replaceState({}, '', '/');
  await checkAuth();
  toast(
    sessionState.verifyEmail
      ? tRaw('verify.confirmed', { email: sessionState.verifyEmail })
      : tRaw('verify.confirmed_short'),
    'success',
  );
}
/** @type {[string, string][]} */
const LOGIN_REQUIRED = [
  ['lu', 'login.user_empty'],
  ['lp', 'login.password_empty'],
];
G('btn-login').onclick = doLogin;
// The server asks unknown names for a code too (no hint which names exist): a corrected name starts over.
G('lu').addEventListener('input', () => {
  if (G('lc-row').hidden) return;
  showCodeRow(false);
  G('lc').value = '';
});
for (const id of ['lu', 'lp', 'lc'])
  G(id).addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      doLogin();
    }
  });
/** The code field is never required: whoever opened it without a factor signs in with it empty.
 * @returns {boolean} whether all are filled */
function loginFieldsFilled() {
  const empty = LOGIN_REQUIRED.filter(([id]) => !(id === 'lp' ? G(id).value : G(id).value.trim()));
  for (const [id, key] of LOGIN_REQUIRED) fieldError(id, empty.some(([l]) => l === id) ? tRaw(key) : '');
  if (empty.length) G(empty[0][0]).focus();
  return !empty.length;
}

/** The server answers every failed login alike (no oracle), so the error stands at the password, naming
 * the code as the other cause; the code row opens, focus stays on the password.
 * @param {import('../../../../frontend-types/api').ApiResponse<'POST', '/v2/auth/login'>} d @param {string} code */
function askSecondFactor(d, code) {
  G('lc').value = '';
  G('lc-passkey').hidden = !d.passkey;
  showCodeRow(true);
  if (code) formError(G('lerr'), d.error || tRaw('login.refused'), ['lp', 'lc']);
  else formError(G('lerr'), tRaw('login.code_maybe'), ['lp']);
}
G('lc-open').onclick = () => {
  showCodeRow(true);
  G('lc').focus();
};

/** "All accounts" before showApp(), so the selects are created with the reset value.
 * @param {import('../../../../frontend-types/api').ApiResponse<'POST', '/v2/auth/login'>} d */
function enterAfterLogin(d) {
  if (sessionState.previousAccount !== null && sessionState.previousAccount !== d.user?.id) {
    location.reload();
    return;
  }
  // A new session starts with an empty copy, whoever held the device before.
  background(clearOfflineData(), 'session:clearOfflineData');
  setAccount(
    /** @type {import('../../core/state.js').Account} */ ({
      ...d,
      ...(d.user || {}),
      isAdmin: d.user?.is_admin === true,
    }),
  );
  resetScopeModes();
  formError(G('lerr'), '');
  G('login-hint').hidden = true;
  sessionState.signedInUm = Date.now();
  sessionState.cookieSet = d.cookie_missing === false;
  openApp();
}

/** Both filled: usually the password is wrong, so go there. @param {import('../../../../frontend-types/api').ApiResponse<'POST', '/v2/auth/login'>} d */
function loginRefused(d) {
  const err = d.error || tRaw('settings.error');
  formError(G('lerr'), err, ['lp', 'lu']);
  if (d.unverified || d.code === 'email_not_confirmed') {
    setHtml(
      G('lerr'),
      html`${err}${html` <a class="text-accent" href="#" data-click="resendConfirmation">`}${tRaw('auth.resend_mail')}${html`</a>`}`,
    );
  }
}

async function doLogin() {
  // The summary message at the top stays for what only the server knows (wrong credentials, lock).
  formError(G('lerr'), '');
  G('login-hint').hidden = true;
  if (!loginFieldsFilled()) return;
  const b = G('btn-login');
  // The login takes a second or two (password hashing): the label says that it is running.
  const free = buttonBusy(b, tRaw('login.busy'));
  const code = G('lc').value.trim();
  const d = await api('POST', '/v2/auth/login', {
    username: G('lu').value,
    password: G('lp').value,
    without_token: true,
    ...(code ? { code } : {}),
  });
  free();
  if (d.second_factor) {
    askSecondFactor(d, code);
    return;
  }
  showCodeRow(false);
  G('lc').value = '';
  // The server did not set the cookie at all: opening the app would mean "expired" again right away.
  if (d.success && d.cookie_missing) showLogin({ expired: true, ...cookieMissingHint(d.user?.is_admin) });
  else if (d.success) enterAfterLogin(d);
  else loginRefused(d);
}
G('btn-logout').onclick = async () => {
  // A token from an older login is invalidated along with it.
  const _wt = tabStored.get('webToken');
  // Logged out first, so requests ending with 401 do not report "session expired".
  sessionState.previousAccount = loggedInAccount?.id ?? null;
  setAccount(null);
  // The kept lists go before anything else: the next person at this device must not read them offline.
  await background(clearOfflineData(), 'session:clearOfflineData');
  await background(
    apiRaw('POST', '/v2/auth/logout', {
      headers: _wt ? { Authorization: 'Bearer ' + _wt } : {},
    }),
    'session:apiRaw',
  );
  tabStored.remove('webToken');
  // Reload instead of cleaning up, or the previous account's lists, dialogs and language would stay.
  stored.remove('bim_lang');
  showLogin();
  if (navigator.onLine !== false) location.replace('/');
  else addEventListener('online', () => location.replace('/'), { once: true });
};

// Without information about the account: the server answers the same for every address.
async function resendConfirmation() {
  const email = G('lu').value.trim();
  if (!email.includes('@')) {
    toast(tRaw('auth.resend_need_email'), 'info');
    G('lu').focus();
    return;
  }
  const d = await api('POST', '/v2/auth/resend-confirmation', { email });
  toast(d.message || d.error || tRaw('settings.error'), d.success ? 'success' : 'error');
}
/**
 * Empty states lead to the field the first entry belongs in.
 * @param {string} id
 */
function focusField(id) {
  const f = G(id);
  const toggle = f?.closest('details');
  if (toggle) toggle.open = true;
  f?.scrollIntoView({ block: 'center' });
  f?.focus();
}

registerActions({
  showPanel,
  resendConfirmation,
  focusField,
  requiredLogout,
  toggleSecret,
});
