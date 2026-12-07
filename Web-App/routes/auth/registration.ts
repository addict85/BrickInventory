/** Without login: registration, email confirmation and forgotten password.
 * Every response reveals equally little about whether an account exists. */
import { ipThrottle } from '../../src/account/http/login';
import { errorText, responseLanguage, failDomain } from '../../src/infra/errorTexts';
import { baseUrl, hintWithoutBaseUrl } from '../../src/infra/baseUrl';
import { contractRouter, type OpenRequest, type Reply } from '../../src/http/contractRouter';
import { passwordLack, USERNAME_RE, emailValid, nameValid } from '../../src/account';
import { relyingParty } from '../../src/factors';
import type { Services } from '../../src/services';

/** The reason of the first rejection, or null if the input is sufficient. */
function registrationShortfall(e: OpenRequest<'POST /api/v2/auth/register'>['input']) {
  if (!e.username || !e.email || !e.password) return 'registration_fields' as const;
  const lack = passwordLack(e.password, e.username);
  if (lack) return lack;
  if (!emailValid(e.email)) return 'email_invalid' as const;
  if (!USERNAME_RE.test(e.username)) return 'username_invalid' as const;
  if (!nameValid(e.first_name) || !nameValid(e.last_name)) return 'name_invalid' as const;
  return null;
}

type Deps = Pick<Services, 'settings' | 'mail' | 'account'>;

export function buildRegistrationRouter(d: Deps) {
  const router = contractRouter('/api/v2/auth');
  router.endpoint('GET /api/v2/auth/registration-status', (req, res) => getAuthRegistrationStatus(d, req, res));
  router.endpoint('POST /api/v2/auth/register', ipThrottle(d.account, 'register', 5, 60 * 60 * 1000), req =>
    postAuthRegister(d, req),
  );
  router.endpoint(
    'POST /api/v2/auth/resend-confirmation',
    ipThrottle(d.account, 'bestaetigung-erneut', 5, 60 * 60 * 1000),
    req => postAuthResendConfirmation(d, req),
  );
  router.endpoint(
    'POST /api/v2/auth/confirm-email/preview',
    ipThrottle(d.account, 'email-vorschau', 30, 60 * 60 * 1000),
    req => postAuthConfirmEmailPreview(d, req),
  );
  router.endpoint(
    'POST /api/v2/auth/confirm-email',
    ipThrottle(d.account, 'email-bestaetigen', 30, 60 * 60 * 1000),
    req => postAuthConfirmEmail(d, req),
  );
  router.endpoint(
    'POST /api/v2/auth/forgot-password',
    ipThrottle(d.account, 'forgot-password', 5, 60 * 60 * 1000),
    req => postAuthForgotPassword(d, req),
  );
  router.endpoint(
    'POST /api/v2/auth/reset-password',
    ipThrottle(d.account, 'reset-password', 10, 60 * 60 * 1000),
    req => postAuthResetPassword(d, req),
  );
  router.endpoint(
    'POST /api/v2/auth/cancel-takeover',
    ipThrottle(d.account, 'uebernahme-abbrechen', 20, 60 * 60 * 1000),
    req => postAuthCancelTakeover(d, req),
  );
  router.endpoint('POST /api/v2/auth/email-not-me', ipThrottle(d.account, 'email-nicht-ich', 20, 60 * 60 * 1000), req =>
    postAuthEmailNotMe(d, req),
  );
  router.endpoint('POST /api/v2/auth/lock-account', ipThrottle(d.account, 'konto-sperren', 20, 60 * 60 * 1000), req =>
    postAuthLockAccount(d, req),
  );
  router.endpoint(
    'POST /api/v2/auth/approve-login',
    ipThrottle(d.account, 'anmeldung-freigeben', 20, 60 * 60 * 1000),
    req => postAuthApproveLogin(d, req),
  );
  return router;
}

// The login form only shows paths this server supports; without mail, registration would end in an account nobody can confirm.
async function getAuthRegistrationStatus(
  d: Deps,
  _req: OpenRequest<'GET /api/v2/auth/registration-status'>,
  res: Reply<'GET /api/v2/auth/registration-status'>,
) {
  const mail = await d.mail.mailReady();
  res.json({
    enabled: mail && (await d.settings.registrationOpen()),
    passkey: !!relyingParty(),
    forgot_password: mail,
    mail_delivery: mail,
  });
}

async function postAuthRegister(d: Deps, req: OpenRequest<'POST /api/v2/auth/register'>) {
  const { username, email, first_name, last_name, password, language } = req.input;
  if (!(await d.settings.registrationOpen()) || !(await d.mail.mailReady()))
    failDomain('forbidden', 'registration_disabled');
  const lack = registrationShortfall(req.input);
  if (lack || !username || !email || !password) failDomain('invalid', lack ?? 'registration_fields');
  // Counts every attempt, whether the address exists or not: the rejection reveals nothing.
  const target = await d.account.targetThrottled('register-ziel', email, 3, 60 * 60 * 1000);
  if (target) failDomain('too_many', 'too_many_requests', { minutes: target.waitMin });
  const sent = await d.account.tryRegistration({
    username,
    email,
    first_name,
    last_name,
    password: password,
    lang: language === 'en' ? 'en' : 'de',
  });
  return {
    // The app shows it verbatim and its type requires it; the web reads email_sent.
    message: sent
      ? 'Konto erstellt. Bitte bestätige deine E-Mail-Adresse.'
      : 'Konto erstellt, aber die Bestätigungsmail ging nicht hinaus. Der Verwalter kann das Konto freischalten.',
    email_sent: sent,
    // Registration requires a mail server (above): the console never prints the link.
    console_mode: false,
  };
}

// Like /forgot-password: same answer and duration whether an unconfirmed account exists or not.
async function postAuthResendConfirmation(d: Deps, req: OpenRequest<'POST /api/v2/auth/resend-confirmation'>) {
  const { email } = req.input;
  if (!emailValid(email)) failDomain('invalid', email ? 'email_invalid' : 'email_required');
  if (!baseUrl()) {
    hintWithoutBaseUrl('bestaetigung-erneut', 'Bestätigungs-Mails werden nicht versendet.');
    failDomain('unavailable', 'confirmation_not_configured');
  }
  await d.account.confirmationAgainRequest(String(email));
  return { message: errorText('confirmation_sent', responseLanguage(req)) };
}

async function postAuthConfirmEmailPreview(d: Deps, req: OpenRequest<'POST /api/v2/auth/confirm-email/preview'>) {
  const token = req.input.token;
  const username = token ? await d.account.nameToConfirmation(String(token)) : null;
  if (!username) failDomain('invalid', 'confirmation_link_invalid');
  return { username };
}

async function postAuthConfirmEmail(d: Deps, req: OpenRequest<'POST /api/v2/auth/confirm-email'>) {
  await d.account.verifyEmailToken(req.input.token);
  return {};
}

async function postAuthForgotPassword(d: Deps, req: OpenRequest<'POST /api/v2/auth/forgot-password'>) {
  const { email } = req.input;
  if (!emailValid(email)) failDomain('invalid', email ? 'email_invalid' : 'email_required');
  // Before the user lookup, so the rejection reveals nothing about the address.
  if (!baseUrl()) {
    hintWithoutBaseUrl('passwort-reset', 'Passwort-vergessen-Mails werden nicht versendet.');
    failDomain('unavailable', 'password_reset_not_configured');
  }
  // Always the same answer after the same minimum duration, whether the address exists or not.
  await d.account.resetLinkRequest(String(email));
  return { message: 'Falls die E-Mail existiert, wurde ein Link gesendet.' };
}

async function postAuthResetPassword(d: Deps, req: OpenRequest<'POST /api/v2/auth/reset-password'>) {
  const { token, password } = req.input;
  if (!token || !password) failDomain('invalid', 'token_password_required');
  const lack = passwordLack(password);
  if (lack) failDomain('invalid', lack);
  const user = await d.account.accountToResetLink(token);
  if (!user) failDomain('invalid', 'token_invalid');
  // Only the account behind the token knows the name; the rule applies as on all other paths.
  const nameLack = passwordLack(password, user.username);
  if (nameLack) failDomain('invalid', nameLack);
  // Only the request that consumes the link sets its password.
  const uid = await d.account.setPasswordPerLink(token, password);
  if (!uid) failDomain('invalid', 'token_invalid');
  return { message: 'Passwort erfolgreich geändert.' };
}

// Links from mails, without login: the token is the right, the throttle stops guessing.
async function postAuthCancelTakeover(d: Deps, req: OpenRequest<'POST /api/v2/auth/cancel-takeover'>) {
  await d.account.redeemMailLink('abbrechen', req.input.token ?? '');
  return {};
}

// „Das war ich nicht“ from the mail to the old address: takes the change back, ends every access.
async function postAuthEmailNotMe(d: Deps, req: OpenRequest<'POST /api/v2/auth/email-not-me'>) {
  await d.account.redeemMailLink('not_me', req.input.token ?? '');
  return {};
}

// "This wasn't me" from a notice mail (src/account/accountNotice.ts): locks the account.
async function postAuthLockAccount(d: Deps, req: OpenRequest<'POST /api/v2/auth/lock-account'>) {
  await d.account.redeemMailLink('lock', req.input.token ?? '');
  return {};
}

async function postAuthApproveLogin(d: Deps, req: OpenRequest<'POST /api/v2/auth/approve-login'>) {
  await d.account.redeemMailLink('freigeben', req.input.token ?? '');
  return {};
}
