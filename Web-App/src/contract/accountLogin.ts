// The schemas of signing in: by password, passkey or a paired app's QR code.
import { z } from 'zod';
import { time, whole } from './base';
import { AttestationRefusal } from './device';
import { TokenDetails, TokenInfo } from './accountSessions';

export const User = z.looseObject({
  id: z.number().int(),
  username: z.string(),
  is_admin: z.boolean(),
});

/** The QR login only grants app rights; it names no is_admin. */
/** secondFactorRequired: admin rights without TOTP; until set up, everything else answers 403. */
export const LoginUser = User.extend({
  is_admin: z.boolean().optional(),
  mustChangePassword: z.boolean().optional(),
  secondFactorRequired: z.boolean().optional(),
});

export const LoginResponse = z.looseObject({
  success: z.boolean(),
  token: z.string().nullable().optional(),
  /** The app also reads the refusal (zweiter_faktor) into this shape; the account is missing there. */
  user: LoginUser.optional(),
  error: z.string().nullable().optional(),
  second_factor: z.boolean().optional(),
  never_expires: z.boolean(),
  token_info: TokenDetails.nullable().optional(),
  cookie_missing: z.boolean(),
  request_key_bound: z.boolean().optional(),
  /** With request_key_bound: false for a key without attestation (REQUEST_KEY_WITHOUT_ATTESTATION). Nullable because
   * older servers do not send it. */
  request_key_attested: z.boolean().nullable().optional(),
  /** Without request_key_bound: why the attestation was refused; missing if something else was the reason. */
  request_key_refusal: AttestationRefusal.optional(),
});

export const MeResponse = z.looseObject({
  success: z.boolean(),
  loggedIn: z.boolean(),
  user: User.extend({ mustChangePassword: z.boolean().optional(), secondFactorRequired: z.boolean() })
    .nullable()
    .optional(),
  token_expires: time.nullable().optional(),
  token_last_used: time.nullable().optional(),
  token_info: TokenInfo.nullable().optional(),
});

/** Like the password login: with `mit_token` (app) the token comes along too. */
export const PasskeyLogin = LoginResponse.extend({
  success: z.literal(true),
  user: z.looseObject({
    id: whole,
    username: z.string(),
    is_admin: z.boolean(),
    mustChangePassword: z.boolean().optional(),
    secondFactorRequired: z.boolean().optional(),
  }),
});

/** The scan registers the device; the code is shown by the app and typed in the browser. */
export const QrMessage = z.looseObject({
  success: z.literal(true),
  waiting: z.literal(true),
  pickup: z.string(),
  code: z.string(),
  expires_in: whole,
});

/** At first only `waiting`, with `preview` only `username`, otherwise a login including the nonce for the attestation.
 * Without cookie_missing: the pickup always yields a token, never a session. */
export const QrPickup = LoginResponse.omit({
  cookie_missing: true,
  request_key_bound: true,
  request_key_attested: true,
  request_key_refusal: true,
}).extend({
  waiting: z.boolean(),
  never_expires: z.boolean().optional(),
  username: z.string().optional(),
  preview: z.literal(true).optional(),
  key_nonce: z.string().optional(),
});
