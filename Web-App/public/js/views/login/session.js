// Login, logout and building the app afterwards. At the top of the import graph: it may start or clear
// every view; the API wrapper only reports a session end as an event.
import { stored, tabStored } from '../../core/storage.js';
import { registerActions } from '../../core/registry.js';
import { subscribe, emit } from '../../core/events.js';
import { LANG, applyLang, tText } from '../../../i18n.js';
import { api, apiRaw } from '../../generic/api.js';
import { byId } from '../../generic/dom.js';
import { formError, passwordRuleText, toggleSecret } from '../../generic/form.js';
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
  codeUsedHere,
  showCodeRow,
  showLogin,
  showPanel,
  showRequiredSwitch,
  showSecondRequired,
} from '../../components/login-panels.js';
import { clearOfflineData } from '../../generic/offline-data.js';
import {
  cookieMissingHint,
  doLogin,
  focusField,
  openApp,
  readableOnTheWay,
  requiredLogout,
  resendConfirmation,
  sessionState,
  withoutHttps,
} from './login-form.js';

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
// The operator's part (COOKIE_SECURE) only when the cookie is really missing.
const _withoutHttpsHint = byId('login-without-https');
if (_withoutHttpsHint) _withoutHttpsHint.hidden = !readableOnTheWay();

byId('btn-required')?.addEventListener('click', async () => {
  const newValue = byId('required-new').value,
    err = byId('required-err');
  formError(err, '');
  const rule = passwordRuleText(newValue);
  if (rule) return formError(err, rule, ['required-new']);
  if (newValue !== byId('required-repeat').value)
    return formError(err, tText('settings.password.mismatch'), ['required-repeat']);
  const d = await withStepUp(
    proof => api('POST', '/v2/auth/change-password', { newPassword: newValue, ...proof }),
    'current',
  );
  // No answer means the step-up dialog was cancelled: nothing to show.
  if (d?.success) location.reload();
  else if (d) formError(err, d.error || tText('settings.error'), ['required-new']);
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

byId('btn-verify')?.addEventListener('click', async () => {
  const err = byId('verify-err'),
    btn = byId('btn-verify');
  formError(err, '');
  btn.disabled = true;
  const d = await api('POST', '/v2/auth/confirm-email', { token: sessionState.verifyToken });
  btn.disabled = false;
  if (!d.success) {
    formError(err, d.error || tText('settings.error'));
    return;
  }
  sessionState.verifyToken = null;
  if (sessionState.verifySignedIn) {
    await confirmedSignedIn();
    return;
  }
  history.replaceState({}, '', '/');
  showPanel('login');
  const m = byId('verified-msg');
  if (m) m.hidden = false;
});
byId('link-verify-to-login')?.addEventListener('click', e => {
  e.preventDefault();
  if (sessionState.verifySignedIn) {
    location.replace('/');
    return;
  }
  sessionState.verifyToken = null;
  showPanel('login');
});

byId('btn-reset')?.addEventListener('click', async () => {
  const p = byId('reset-pass').value,
    p2 = byId('reset-pass2').value;
  const err = byId('reset-err');
  formError(err, '');
  if (!p || p !== p2) {
    formError(err, tText('settings.password.mismatch'), [p ? 'reset-pass2' : 'reset-pass']);
    return;
  }
  const rule = passwordRuleText(p);
  if (rule) {
    formError(err, rule, ['reset-pass']);
    return;
  }
  if (!sessionState.resetToken) {
    formError(err, tText('reset.invalid_token'));
    return;
  }
  const btn = byId('btn-reset');
  btn.disabled = true;
  btn.textContent = tText('reset.saving');
  const d = await api('POST', '/v2/auth/reset-password', { token: sessionState.resetToken, password: p });
  btn.disabled = false;
  btn.textContent = tText('reset.button');
  if (d.success) {
    byId('reset-form').hidden = true;
    byId('reset-success').hidden = false;
    byId('reset-success').textContent = tText('reset.done');
    setTimeout(() => showPanel('login'), 2000);
  } else {
    formError(err, d.error || tText('settings.error'));
  }
});

// ── AUTH ──────────────────────────────────────────────

async function checkAuth() {
  // The language applies before login, so login and startup screens are translated.
  applyLang(LANG, false);
  // The session check runs beside the startup poll. A server that was still starting is asked again
  // unless its early answer already said whether a session exists.
  const early = checkSession();
  const readyAtOnce = await waitForStartup();
  const first = await early;
  const { d, waitSec } = readyAtOnce || typeof first.d.loggedIn === 'boolean' ? first : await checkSession();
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
    byId('app').hidden = true;
    // Don't override reset/verified panels that were already set from URL params
    if (
      !sessionState.resetToken &&
      !sessionState.verifyToken &&
      !openMailLink() &&
      byId('verified-msg')?.hidden !== false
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
  if (u && u.username !== account) return tText('verify.foreign_account', { account, me: u.username });
  if (u?.new_email) return tText('verify.pending', { email: u.new_email, account: u.username });
  return tText('verify.account', { account });
}

/**
 * Before redeeming, the server names the link's account, and the button names it once more: whoever opens the
 * one of a foreign account from two identical mails sees its name before confirming its address.
 * @param {boolean} loggedIn
 */
async function showConfirmationTarget(loggedIn) {
  const el = byId('verify-target'),
    btn = byId('btn-verify');
  if (!el || !btn) return;
  btn.disabled = true;
  const v = await api('POST', '/v2/auth/confirm-email/preview', { token: sessionState.verifyToken });
  const p = loggedIn ? await api('GET', '/v2/auth/profile') : null;
  const u = p?.success ? p.user : null;
  if (!v?.success) {
    formError(byId('verify-err'), v?.error || tText('settings.error'));
    // When logged in still say what is waiting for the own account; the link cannot be confirmed.
    if (u) {
      el.textContent = u.new_email
        ? tText('verify.pending', { email: u.new_email, account: u.username })
        : tText('verify.nothing_pending', { account: u.username });
      confirmationSignedIn(u.new_email);
    }
    return;
  }
  el.textContent = confirmationTarget(v.username, u);
  btn.removeAttribute('data-i18n');
  btn.textContent = tText('verify.button_account', { account: v.username });
  btn.disabled = false;
  if (u) confirmationSignedIn(u.new_email);
}
/**
 * @param {string | null | undefined} email
 */
function confirmationSignedIn(email) {
  sessionState.verifyEmail = email || null;
  const back = byId('link-verify-to-login');
  if (back) {
    back.textContent = tText('verify.to_collection');
    back.removeAttribute('data-i18n');
  }
  byId('btn-verify')?.classList.toggle('btn-primary', !!email);
  byId('btn-verify')?.classList.toggle('btn-secondary', !email);
}
/** Into the app without reloading, so that the feedback stays. */
async function confirmedSignedIn() {
  history.replaceState({}, '', '/');
  await checkAuth();
  toast(
    sessionState.verifyEmail
      ? tText('verify.confirmed', { email: sessionState.verifyEmail })
      : tText('verify.confirmed_short'),
    'success',
  );
}
byId('btn-login').onclick = doLogin;
// The server asks unknown names for a code too (no hint which names exist): a corrected name starts over.
byId('lu').addEventListener('input', () => {
  if (byId('lc-row').hidden || codeUsedHere()) return;
  showCodeRow(false);
  byId('lc').value = '';
});
for (const id of ['lu', 'lp', 'lc'])
  byId(id).addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      doLogin();
    }
  });

byId('lc-open').onclick = () => {
  showCodeRow(true);
  byId('lc').focus();
};

byId('btn-logout').onclick = async () => {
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

registerActions({
  showPanel,
  resendConfirmation,
  focusField,
  requiredLogout,
  toggleSecret,
});
