import { z } from 'zod';
import { input } from './input';
import { type Route, Success, whole, legacyConfirmation, stepUpProof, WITHOUT_BODY, TEXT, CALLERS } from './base';
import { GenericResponse, withRequestKey } from './shared';
import {
  PasskeyCreated,
  PasskeyList,
  PasskeyOnlyState,
  PasskeyOptions,
  SecondFactorCodes,
  SecondFactorSetup,
  SecondFactorState,
} from './accountFactors';
import { QrCompareCode, QrPairingState, QrToken } from './accountQr';
import {
  AccountActive,
  AccountList,
  SessionsResponse,
  TokenCreated,
  TokenRevocation,
  TokenRotation,
  TokensResponse,
  Withdrawn,
} from './accountSessions';
import { LoginResponse, MeResponse, PasskeyLogin, QrMessage, QrPickup } from './accountLogin';
export { LoginResponse, LoginUser, MeResponse, PasskeyLogin, QrMessage, QrPickup, User } from './accountLogin';
export {
  AccountActive,
  AccountInList,
  AccountList,
  AppToken,
  BrowserSession,
  SessionsResponse,
  TokenCreated,
  TokenDetails,
  TokenInfo,
  TokenRevocation,
  TokenRotation,
  TokensResponse,
  Withdrawn,
} from './accountSessions';

// The factor schemas live apart, as the guest's value tables do in sharesFinances.ts.
export * from './accountFactors';
export * from './accountQr';

export const ForgotPasswordResponse = z.looseObject({
  success: z.boolean(),
  message: z.string().nullable(),
  error: z.string().nullable().optional(),
});

export const Profile = z.looseObject({
  id: z.number().int(),
  username: z.string(),
  email: z.string().nullable(),
  first_name: z.string().nullable(),
  last_name: z.string().nullable(),
  email_verified: z.boolean(),
  /** Requested but not yet confirmed; until then `email` applies. */
  new_email: z.string().nullable(),
});

export const ProfileResponse = z.looseObject({
  success: z.boolean(),
  user: Profile.nullable(),
  error: z.string().nullable().optional(),
});

export const RegisterResponse = z.looseObject({
  success: z.boolean(),
  email_sent: z.boolean(),
  console_mode: z.boolean(),
  error: z.string().nullable().optional(),
});

export const RegistrationStatusResponse = z.looseObject({
  enabled: z.boolean(),
  passkey: z.boolean().optional(),
  forgot_password: z.boolean().optional(),
  mail_delivery: z.boolean().optional(),
  /** The languages the server writes mails in; an older server sends none and knows de and en. */
  languages: z.array(z.string()).optional(),
});

/** Number of deleted rows, as when revoking a token. */
export const Deleted = z.looseObject({ success: z.literal(true), deleted: whole });
/** `deleted` counts the browser sessions, `accesses` the app accesses. */
export const OthersEnded = Deleted.extend({ accesses: whole });

export const ProfileSaved = GenericResponse.extend({
  emailChanged: z.boolean().optional(),
  emailSent: z.boolean().optional(),
});

/** Inputs of the account routes: type and length. The rules (USERNAME_RE, password) are the account
 * area's (registrationFlow, checkProfileChange): their refusals name the field. Free text is limited,
 * the columns are `text`; `label` is missing because tokenLabel() shortens or replaces every value. */
const txt = (n: number) => z.string().max(n).optional();
/** The token of a mail link: without one the link is as invalid as with a wrong one (409, the page's text). */
const linkToken = (max: number, code: 'cancel_link_invalid' | 'approval_link_invalid') =>
  input.requiredText(max, 'conflict', code);
const optionalText = (n: number) => z.string().max(n).nullable().optional();
/** For an admin account: from when the change applies (src/account/admin/adminActions.ts). */
export const AdminRoute = Success.extend({ effective_at: z.string().optional() });
const PASSWORD = 1024;
const code = z
  .union([z.string().max(64), z.number()])
  .nullable()
  .optional();
/** What a token should be called and how long it applies. A long `label` is shortened by tokenLabel(), not refused. */
const label = z.string().max(10_000).nullable().optional();
const tokenRequest = { label, never_expires: z.boolean().optional(), scope: txt(20) };
const Credentials = z.strictObject({
  username: txt(254),
  password: txt(PASSWORD),
  code,
  without_token: z.boolean().optional(),
  ...withRequestKey(tokenRequest),
  passkey: z.record(z.string(), z.unknown()).nullable().optional(),
});
const Registration = z.strictObject({
  username: txt(64),
  email: txt(254),
  first_name: optionalText(100),
  last_name: optionalText(100),
  password: txt(PASSWORD),
  language: txt(10),
});
/** `password` only so that the route can point to /change-password. */
const ProfileChange = {
  username: txt(64),
  email: optionalText(254),
  first_name: optionalText(100),
  last_name: optionalText(100),
  password: txt(PASSWORD),
};
/** The app sends `password: null` along (ZweiterFaktorAnfrage); the route accepts no value. */
const CodeOnly = z.strictObject({ code, password: z.null().optional() });
/** A writing step of the user management: web only, with a fresh proof (requireAdminStepUp). `admin_password`,
 * because creating an account and setting a password already use `password` for the target's. */
const adminStep = <R extends z.ZodType, F extends z.ZodRawShape = Record<never, z.ZodType>>(
  response: R,
  fields: F = {} as F,
) => ({
  access: 'admin' as const,
  clients: CALLERS.webAdministration,
  response,
  ...stepUpProof(fields, 'admin_password'),
});

export const routes = {
  'GET /api/v2/auth/registration-status': { access: 'public', small: true, response: RegistrationStatusResponse },
  'GET /api/v2/auth/profile': { access: 'login', response: ProfileResponse },
  'GET /api/v2/auth/second-factor': { access: 'login', response: SecondFactorState },
  'GET /api/v2/auth/me': { access: 'public', response: MeResponse },
  'GET /api/v2/settings/tokens': { access: 'login', small: true, response: TokensResponse },
  'GET /api/v2/settings/sessions': {
    access: 'login',
    clients: CALLERS.webSessions,
    small: true,
    response: SessionsResponse,
  },
  'POST /api/v2/auth/login': { access: 'public', response: LoginResponse, input: Credentials, secret: true },
  'POST /api/v2/auth/qr-login': {
    access: 'public',
    clients: CALLERS.appDevice,
    response: QrMessage,
    input: z.strictObject({ token: txt(200), label }),
    secret: true,
  },
  'POST /api/v2/auth/qr-login/collect': {
    access: 'public',
    clients: CALLERS.appDevice,
    response: QrPickup,
    input: z.strictObject({ pickup: txt(100), preview: z.boolean().optional() }),
    secret: true,
  },
  'POST /api/v2/auth/qr-login/discard': {
    access: 'public',
    clients: CALLERS.appDevice,
    response: Success,
    input: z.strictObject({ pickup: txt(100) }),
    secret: true,
  },
  'GET /api/v2/auth/qr-pairing/:id': { access: 'login', clients: CALLERS.webQrPairing, response: QrPairingState },
  'POST /api/v2/auth/qr-pairing/:id/confirm': {
    access: 'login',
    clients: CALLERS.webQrPairing,
    response: Success,
    input: z.strictObject({ code: txt(20) }),
  },
  'POST /api/v2/auth/qr-pairing/:id/compare-code': {
    access: 'login',
    clients: CALLERS.webQrPairing,
    response: QrCompareCode,
    input: z.strictObject({ nonce: z.string().regex(/^\d{6}$/) }),
  },
  'POST /api/v2/auth/qr-pairing/:id/reject': {
    access: 'login',
    clients: CALLERS.webQrPairing,
    response: Success,
    input: WITHOUT_BODY,
  },
  'POST /api/v2/auth/logout': { access: 'public', input: WITHOUT_BODY, response: GenericResponse },
  'POST /api/v2/auth/register': { access: 'public', response: RegisterResponse, input: Registration },
  'POST /api/v2/auth/forgot-password': {
    access: 'public',
    response: ForgotPasswordResponse,
    input: z.strictObject({ email: txt(254) }),
  },
  'POST /api/v2/auth/resend-confirmation': {
    access: 'public',
    clients: CALLERS.webMailLink,
    response: ForgotPasswordResponse,
    input: z.strictObject({ email: txt(254) }),
  },
  'POST /api/v2/auth/confirm-email': {
    access: 'public',
    clients: CALLERS.webMailLink,
    response: Success,
    input: z.strictObject({ token: txt(200) }),
  },
  'POST /api/v2/auth/confirm-email/preview': {
    access: 'public',
    clients: CALLERS.webMailLink,
    response: z.looseObject({ success: z.literal(true), username: z.string() }),
    input: z.strictObject({ token: txt(200) }),
  },
  'PUT /api/v2/auth/profile': {
    access: 'login',
    response: ProfileSaved,
    ...stepUpProof(ProfileChange, 'password_current'),
  },
  'POST /api/v2/auth/change-password': {
    access: 'login',
    response: GenericResponse,
    ...stepUpProof(
      { newPassword: z.string().max(PASSWORD).optional(), passkeys_revoked: z.boolean().optional() },
      'current',
    ),
  },
  'POST /api/v2/auth/second-factor/setup': {
    access: 'login',
    response: SecondFactorSetup,
    ...stepUpProof(),
    secret: true,
    step: 'second_factor',
  },
  'POST /api/v2/auth/second-factor/confirm': {
    access: 'login',
    response: SecondFactorCodes,
    input: CodeOnly,
    secret: true,
  },
  'POST /api/v2/auth/second-factor/disable': { access: 'login', response: GenericResponse, ...stepUpProof() },
  'POST /api/v2/auth/second-factor/codes': {
    access: 'login',
    response: SecondFactorCodes,
    ...stepUpProof(),
    secret: true,
    step: 'second_factor',
  },
  'DELETE /api/v2/settings/tokens/:tokenId': { access: 'login', response: TokenRevocation, ...legacyConfirmation() },
  'DELETE /api/v2/settings/sessions/:sessionId': {
    access: 'login',
    clients: CALLERS.webSessions,
    response: TokenRevocation,
    input: WITHOUT_BODY,
  },
  // Public, it checks itself: an unlimited token past the mandatory deadline still applies here.
  'POST /api/v2/auth/rotate-token': {
    access: 'public',
    clients: CALLERS.appDevice,
    input: WITHOUT_BODY,
    response: TokenRotation,
    secret: true,
  },
  'GET /api/v2/auth/users': { access: 'admin', clients: CALLERS.webAdministration, small: true, response: AccountList },
  'POST /api/v2/auth/users': adminStep(Success, {
    is_admin: input.toggleOrNo('is_admin'),
    isAdmin: input.toggleOrNo('isAdmin').meta({ deprecated: true, description: 'former name of is_admin' }),
    username: z.string().max(64).optional(),
    password: z.string().max(PASSWORD).optional(),
  }),
  'PUT /api/v2/auth/users/:id/admin': adminStep(AdminRoute, { is_admin: input.flag('is_admin') }),
  'PUT /api/v2/auth/users/:id/active': adminStep(AccountActive, { is_active: input.flag('is_active') }),
  'PUT /api/v2/auth/users/:id/approve': adminStep(Success),
  'PUT /api/v2/auth/users/:id/password': adminStep(AdminRoute, { password: z.string().max(PASSWORD).optional() }),
  'DELETE /api/v2/auth/users/:id': adminStep(AdminRoute),
  'DELETE /api/v2/auth/users/:id/announced': adminStep(Withdrawn),
  'DELETE /api/v2/auth/account': { access: 'login', response: Success, ...stepUpProof() },
  'DELETE /api/v2/auth/users/:id/second-factor': adminStep(AdminRoute),
  'POST /api/v2/auth/token-create': {
    access: 'login',
    clients: CALLERS.operator,
    response: TokenCreated,
    ...stepUpProof(tokenRequest),
    secret: true,
  },
  'POST /api/v2/auth/qr-token': {
    access: 'login',
    clients: CALLERS.webQrPairing,
    response: QrToken,
    ...stepUpProof({
      validity: z
        .union([TEXT(20), whole])
        .nullable()
        .optional(),
    }),
    secret: true,
  },
  'POST /api/v2/auth/cancel-takeover': {
    access: 'public',
    clients: CALLERS.webMailLink,
    response: Success,
    input: z.strictObject({ token: linkToken(200, 'cancel_link_invalid') }),
  },
  'POST /api/v2/auth/approve-login': {
    access: 'public',
    clients: CALLERS.webMailLink,
    response: Success,
    input: z.strictObject({ token: linkToken(400, 'approval_link_invalid') }),
  },
  'POST /api/v2/auth/email-not-me': {
    access: 'public',
    clients: CALLERS.webMailLink,
    response: Success,
    input: z.strictObject({ token: linkToken(200, 'cancel_link_invalid') }),
  },
  'POST /api/v2/auth/lock-account': {
    access: 'public',
    clients: CALLERS.webMailLink,
    response: Success,
    input: z.strictObject({ token: linkToken(200, 'cancel_link_invalid') }),
  },
  'POST /api/v2/auth/reset-password': {
    access: 'public',
    clients: CALLERS.webMailLink,
    response: ForgotPasswordResponse,
    input: z.strictObject({ token: txt(200), password: txt(PASSWORD) }),
  },
  'GET /api/v2/auth/passkeys': { access: 'login', small: true, response: PasskeyList },
  'DELETE /api/v2/auth/passkeys/:id': { access: 'login', response: Deleted, ...stepUpProof() },
  // Both directions take the step-up: switching off reopens the password, switching on locks other devices out.
  'PUT /api/v2/auth/passkey-only': {
    access: 'login',
    clients: CALLERS.webFeature,
    response: PasskeyOnlyState,
    ...stepUpProof({ enabled: z.boolean() }),
  },
  'POST /api/v2/auth/passkey/register/options': { access: 'login', response: PasskeyOptions, ...stepUpProof() },
  'POST /api/v2/auth/passkey/register': {
    access: 'login',
    response: PasskeyCreated,
    input: z.strictObject({
      name: optionalText(100),
      response: z.record(z.string(), z.unknown()).nullable().optional(),
    }),
  },
  'POST /api/v2/auth/passkey/login/options': {
    access: 'public',
    input: z.strictObject({ purpose: TEXT(40).optional() }),
    response: PasskeyOptions,
  },
  'POST /api/v2/auth/passkey/login': {
    access: 'public',
    response: PasskeyLogin,
    secret: true,
    input: z.strictObject({
      response: z.record(z.string(), z.unknown()).nullable().optional(),
      with_token: z.boolean().optional(),
      ...withRequestKey(tokenRequest),
    }),
  },
  'POST /api/v2/settings/sessions/end-others': {
    access: 'login',
    response: OthersEnded,
    ...legacyConfirmation({ accesses: z.boolean().optional() }),
  },
} satisfies Record<string, Route>;
