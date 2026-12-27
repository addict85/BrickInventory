// The schemas of an account's app tokens and browser sessions, and of the admin's account list.
import { z } from 'zod';
import { time, whole } from './base';

export const AppToken = z.looseObject({
  token_id: z.string(),
  label: z.string().nullable(),
  created_at: time.nullable(),
  last_used: time.nullable(),
  expires_at: time.nullable(),
  never_expires: z.boolean(),
  current: z.boolean(),
  token_prefix: z.string().nullable(),
  hard_expires_at: time.nullable(),
  scope: z.string(),
  ip_range: z.string().nullable(),
  rotated_at: time,
  /** The family signs every request with its device key (X-Request-Proof); false: the token alone opens it.
   * Optional although this server always sends it: servers of API version 2 before it lack the field, and the
   * app must still read their device list. */
  request_bound: z.boolean().optional(),
  /** Whether Android's attestation proves that the key cannot leave the device; false where the operator binds devices
   * that can never prove it, null without a key. Missing on servers that only knew attested keys. */
  request_attested: z.boolean().nullable().optional(),
});

/** What login and swap say about the new token (tokenDetails). */
export const TokenDetails = z.looseObject({
  scope: z.string(),
  expires_at: time.nullable().optional(),
  hard_expires_at: time.nullable(),
  never_expires: z.boolean(),
  rotated_at: time.nullable().optional(),
  rotation_due: z.boolean().optional(),
});

/** /auth/me additionally knows whether the token used should be swapped. */
export const TokenInfo = TokenDetails.extend({
  rotation_due: z.boolean(),
  /** Announces version 3 of the request proof (REQUEST_PROOF): the origin the server checks. Missing: version 2. */
  request_proof_origin: z.string().optional(),
});

export const TokenRotation = z.looseObject({
  success: z.boolean(),
  token: z.string().nullable(),
  token_info: TokenDetails.nullable(),
  old_valid_until: time.nullable(),
  overlap_seconds: z.number().int().nullable(),
});

export const TokenRevocation = z.looseObject({
  success: z.boolean(),
  deleted: z.number().int(),
});

/** A browser session in the device list; `device` is "Firefox · Windows", empty when unknown. */
export const BrowserSession = z.looseObject({
  session_id: z.string(),
  device: z.string(),
  signed_in_at: time,
  last_used: time,
  expires_at: time,
  current: z.boolean(),
});

export const SessionsResponse = z.looseObject({
  success: z.boolean(),
  sessions: z.array(BrowserSession),
});

export const TokensResponse = z.looseObject({
  success: z.boolean(),
  tokens: z.array(AppToken),
  error: z.string().nullable().optional(),
});

/** The admin's account list (web only). */
export const AccountInList = z.looseObject({
  id: whole,
  username: z.string(),
  is_admin: z.boolean(),
  is_active: z.boolean(),
  created_at: time.nullable(),
  second_factor: z.boolean(),
  awaiting_confirmation: z.boolean(),
  announced: z.array(
    z.looseObject({
      type: z.enum(['password', 'second_factor', 'deactivate', 'revoke_role', 'delete']),
      effective_at: z.string(),
    }),
  ),
});

export const AccountList = z.looseObject({ success: z.literal(true), users: z.array(AccountInList) });

/** How many of the caller's own announcements on the account were taken back (0: none of theirs). */
export const Withdrawn = z.looseObject({ success: z.literal(true), withdrawn: whole });

export const AccountActive = z.looseObject({
  success: z.literal(true),
  is_active: z.boolean(),
  effective_at: z.string().optional(),
});

export const TokenCreated = z.looseObject({
  success: z.literal(true),
  token: z.string(),
  label: z.string().nullable(),
  never_expires: z.boolean(),
  token_info: TokenDetails.nullable(),
});
