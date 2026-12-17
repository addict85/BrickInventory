// Login, logout and building the application afterwards. The module stands at the very top of the import graph: it
// may start or clear every view, and no view imports it. The API wrapper only reports a
// session end as an event; the reaction happens here.
import { stored, tabStored } from '../../core/storage.js';
import { registerActions } from '../../core/registry.js';
import { html } from '../../core/escaping.js';
import { subscribe, emit } from '../../core/events.js';
import { resetScopeModes } from '../../components/account-filter.js';
import { LANG, applyLang, tRaw } from '../../../i18n.js';
import { api, apiRaw } from '../../generic/api.js';
import { G, buttonBusy, setHtml } from '../../generic/dom.js';
import { fieldError, formError, passwordRuleText } from '../../generic/form.js';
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
  checkRegistrationEnabled,
  showCodeRow,
  showLogin,
  showPanel,
  showRequiredSwitch,
  showSecondRequired,
} from '../../components/login-panels.js';
import { showApp } from '../../components/app-shell.js';
import { viewState } from '../../core/view-state.js';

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
  /** The last account this page held (expired or logged out): if another one logs in, the page reloads, so no
   * module state, cache or list of the previous account reaches it. */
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
/**
 * A 401 means: the session is no longer valid. Instead of one hint per click above old data it goes
 * back to the login with "session expired" — as in the Android app.
 */
subscribe('sessionEnded', path => {
  if (path.startsWith('/v2/auth/me') || path.startsWith('/v2/auth/login')) return;
  if (!loggedInAccount) return; // was never logged in — nothing to end
  sessionState.previousAccount = loggedInAccount.id;
  const wasAdmin = loggedInAccount.isAdmin;
  setAccount(null);
  // Already without a session right after login, on a page without HTTPS: the Secure cookie is missing.
  // "Expired" sent the operator into a loop of repeated logins.
  const withoutCookie = Date.now() - sessionState.signedInUm < 60_000 && !sessionState.cookieSet && withoutHttps();
  showLogin({ expired: true, hint: withoutCookie ? cookieMissingText(wasAdmin) : undefined });
});
/** Only an administrator can change the server's cookie setting; everyone else is sent to them.
 * @param {boolean | undefined} admin */
const cookieMissingText = admin => tRaw(admin ? 'auth.cookie_missing_admin' : 'auth.cookie_missing');
/** http://localhost counts as a secure context for the browser, but carries no Secure cookie from the server. */
const withoutHttps = () => window.isSecureContext === false || location.protocol === 'http:';
// Up front only the sentence for every user; what the operator has to do (COOKIE_SECURE) is said by auth.cookie_missing
// only when the cookie is really missing.
const _withoutHttpsHint = G('login-without-https');
if (_withoutHttpsHint) _withoutHttpsHint.hidden = !withoutHttps();

function requiredLogout() {
  G('btn-logout')?.click();
}
function openApp() {
  if (loggedInAccount?.mustChangePassword) showRequiredSwitch();
  else if (loggedInAccount?.secondFactorRequired) showSecondRequired();
  else showApp();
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
  // Apply the language (from localStorage or browser language) immediately, so that the login/registration
  // and startup screens are translated BEFORE login too (so far applyLang only ran after login in showApp).
  applyLang(LANG, false);
  await waitForStartup();
  const { d, waitSec } = await checkSession();
  // The login mask is already usable while this question runs. Whoever has logged in meanwhile
  // would otherwise get the mask back from the late answer "no", although the session is valid.
  if (loggedInAccount) return;
  // "Not logged in" (also as a bare 401) leads to the mask; throttling, server errors or no network say
  // nothing about the session, and the mask would suggest it is gone.
  if (d.status === 401) d.loggedIn = false;
  if (typeof d.loggedIn !== 'boolean') {
    sessionUnresolved(d, waitSec, checkAuth);
    return;
  }
  showOffline(false);
  // The user is under `user` with `is_admin`, as in the login response; loggedInAccount keeps isAdmin, id and
  // username. Even when logged in (new address in the profile) confirmation comes first, then the application opens.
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
    G('login-screen').hidden = false;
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
  el.textContent =
    u && u.username !== v.username
      ? tRaw('verify.foreign_account', { account: v.username, me: u.username })
      : u?.new_email
        ? tRaw('verify.pending', { email: u.new_email, account: u.username })
        : tRaw('verify.account', { account: v.username });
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
/** Empty required fields are reported by the field itself, as in the other forms. The code field is
 * never required: whoever opened it without having a factor signs in with it left empty.
 * @returns {boolean} whether all are filled */
function loginFieldsFilled() {
  const empty = LOGIN_REQUIRED.filter(([id]) => !(id === 'lp' ? G(id).value : G(id).value.trim()));
  for (const [id, key] of LOGIN_REQUIRED) fieldError(id, empty.some(([l]) => l === id) ? tRaw(key) : '');
  if (empty.length) G(empty[0][0]).focus();
  return !empty.length;
}

/** The server answers every failed login without a code alike: wrong password, unknown name, locked,
 * or a second factor still missing (no oracle). So it is an error at the password first, naming the code
 * as the other possible cause; the code row opens as an optional field, but the focus stays on the
 * password, the usual culprit. A passkey works instead of the code (js/views/profile/passkeys.js).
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

/** Every login starts with "all accounts" — BEFORE showApp(), so that the select fields are created right
 * away with the reset value. @param {import('../../../../frontend-types/api').ApiResponse<'POST', '/v2/auth/login'>} d */
function enterAfterLogin(d) {
  if (sessionState.previousAccount !== null && sessionState.previousAccount !== d.user?.id) {
    location.reload();
    return;
  }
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
  if (d.success && d.cookie_missing) showLogin({ expired: true, hint: cookieMissingText(d.user?.is_admin) });
  else if (d.success) enterAfterLogin(d);
  else loginRefused(d);
}
G('btn-logout').onclick = async () => {
  // A token from an older login is invalidated along with it.
  const _wt = tabStored.get('webToken');
  // Logged out first: running requests that now end with 401 do not report "session expired".
  // Offline the reload below waits; a login of another account meanwhile reloads instead.
  sessionState.previousAccount = loggedInAccount?.id ?? null;
  setAccount(null);
  await background(
    apiRaw('POST', '/v2/auth/logout', {
      headers: _wt ? { Authorization: 'Bearer ' + _wt } : {},
    }),
    'session:apiRaw',
  );
  tabStored.remove('webToken');
  // Reload instead of cleaning up: lists, dialogs, title and language of the previous account would otherwise stay in the document.
  // The login mask then speaks the browser's language again.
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
});
