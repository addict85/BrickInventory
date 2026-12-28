// The login form: required fields, the second factor, what a refusal says, and how the app opens after it.

import { html } from '../../core/escaping.js';
import { resetScopeModes } from '../../components/account-filter.js';
import { tText } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { byId, buttonBusy, setHtml } from '../../generic/dom.js';
import { fieldError, formError } from '../../generic/form.js';
import { toast } from '../../generic/messages.js';
import { loggedInAccount } from '../../core/state.js';
import { setAccount } from '../../core/state-store.js';
import { background } from '../../generic/error-capture.js';
import { showOffline } from '../../components/start-box.js';
import {
  codeUsedHere,
  rememberCodeUsed,
  showCodeRow,
  showLogin,
  showRequiredSwitch,
  showSecondRequired,
} from '../../components/login-panels.js';
import { jumpTo } from '../../core/targets.js';
import { viewState } from '../../core/view-state.js';
import { clearOfflineData } from '../../generic/offline-data.js';

export const sessionState = viewState(() => ({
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

/** Only an administrator can change the server's cookie setting; everyone else is sent to them.
 * @param {boolean | undefined} admin */
export const cookieMissingHint = admin => ({
  hint: tText('auth.cookie_missing'),
  adminHint: admin ? tText('auth.cookie_missing_admin') : null,
});

/** http://localhost counts as a secure context for the browser, but carries no Secure cookie from the server. */
export const withoutHttps = () => window.isSecureContext === false || location.protocol === 'http:';

/** On the own machine nothing travels over a network, so the warning would be false. */
export const readableOnTheWay = () =>
  withoutHttps() && !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(location.hostname);

export function requiredLogout() {
  byId('btn-logout')?.click();
}

/** The app's code follows only now (main.js registers it as a part): the login page stays small. */
export function openApp() {
  if (loggedInAccount?.mustChangePassword) showRequiredSwitch();
  else if (loggedInAccount?.secondFactorRequired) showSecondRequired();
  else Promise.resolve(jumpTo('showApp')).catch(appNotLoaded);
}

/** Without its code the app cannot open; the login page says so instead of standing still. @param {unknown} e */
function appNotLoaded(e) {
  console.warn('[session] app not loaded:', e);
  showOffline(true);
}

/** @type {[string, string][]} */
const LOGIN_REQUIRED = [
  ['lu', 'login.user_empty'],
  ['lp', 'login.password_empty'],
];

/** The code field is never required: whoever opened it without a factor signs in with it empty.
 * @returns {boolean} whether all are filled */
function loginFieldsFilled() {
  const empty = LOGIN_REQUIRED.filter(([id]) => !(id === 'lp' ? byId(id).value : byId(id).value.trim()));
  for (const [id, key] of LOGIN_REQUIRED) fieldError(id, empty.some(([l]) => l === id) ? tText(key) : '');
  if (empty.length) byId(empty[0][0]).focus();
  return !empty.length;
}

/** The server answers every failed login alike (no oracle), so the text names both causes for everyone. The
 * first time the cursor goes to the code field that just opened; with it left empty, back to the password.
 * @param {import('../../../../frontend-types/api').ApiResponse<'POST', '/v2/auth/login'>} d @param {string} code */
function askSecondFactor(d, code) {
  const opened = byId('lc-row').hidden;
  byId('lc').value = '';
  byId('lc-passkey').hidden = !d.passkey;
  showCodeRow(true);
  if (code) formError(byId('lerr'), d.error || tText('login.refused'), ['lp', 'lc']);
  else formError(byId('lerr'), tText('login.code_maybe'), [opened ? 'lc' : 'lp']);
}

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
  formError(byId('lerr'), '');
  byId('login-hint').hidden = true;
  sessionState.signedInUm = Date.now();
  sessionState.cookieSet = d.cookie_missing === false;
  openApp();
}

/** Both filled: usually the password is wrong, so go there. @param {import('../../../../frontend-types/api').ApiResponse<'POST', '/v2/auth/login'>} d */
function loginRefused(d) {
  const err = d.error || tText('settings.error');
  formError(byId('lerr'), err, ['lp', 'lu']);
  if (d.unverified || d.code === 'email_not_confirmed') {
    setHtml(
      byId('lerr'),
      html`${err}${html` <a class="text-accent" href="#" data-click="resendConfirmation">`}${tText('auth.resend_mail')}${html`</a>`}`,
    );
  }
}

export async function doLogin() {
  // The summary message at the top stays for what only the server knows (wrong credentials, lock).
  formError(byId('lerr'), '');
  byId('login-hint').hidden = true;
  if (!loginFieldsFilled()) return;
  const b = byId('btn-login');
  // The login takes a second or two (password hashing): the label says that it is running.
  const free = buttonBusy(b, tText('login.busy'));
  const code = byId('lc').value.trim();
  const d = await api('POST', '/v2/auth/login', {
    username: byId('lu').value,
    password: byId('lp').value,
    without_token: true,
    ...(code ? { code } : {}),
  });
  free();
  if (d.second_factor) {
    askSecondFactor(d, code);
    return;
  }
  showCodeRow(codeUsedHere());
  byId('lc').value = '';
  // The server did not set the cookie at all: opening the app would mean "expired" again right away.
  if (d.success && code) rememberCodeUsed();
  if (d.success && d.cookie_missing) showLogin({ expired: true, ...cookieMissingHint(d.user?.is_admin) });
  else if (d.success) enterAfterLogin(d);
  else loginRefused(d);
}

// Without information about the account: the server answers the same for every address.
export async function resendConfirmation() {
  const email = byId('lu').value.trim();
  if (!email.includes('@')) {
    toast(tText('auth.resend_need_email'), 'info');
    byId('lu').focus();
    return;
  }
  const d = await api('POST', '/v2/auth/resend-confirmation', { email });
  toast(d.message || d.error || tText('settings.error'), d.success ? 'success' : 'error');
}

/**
 * Empty states lead to the field the first entry belongs in.
 * @param {string} id
 */
export function focusField(id) {
  const f = byId(id);
  const toggle = f?.closest('details');
  if (toggle) toggle.open = true;
  f?.scrollIntoView({ block: 'center' });
  f?.focus();
}
