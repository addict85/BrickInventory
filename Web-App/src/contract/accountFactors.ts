/** The second factor and passkeys of an account; account.ts re-exports them, so they stay in its area. */
import { z } from 'zod';
import { time, whole } from './base';

export const SecondFactorCodes = z.looseObject({
  success: z.boolean(),
  codes: z.array(z.string()),
  error: z.string().nullable().optional(),
});

export const SecondFactorSetup = z.looseObject({
  success: z.boolean(),
  secret: z.string().nullable(),
  otpauth: z.string().nullable(),
  error: z.string().nullable().optional(),
});

export const SecondFactorState = z.looseObject({
  success: z.boolean(),
  active: z.boolean(),
  codes_left: z.number().int(),
  /** Open codes could be of the old kind (before 01.11.2026) and then only apply until then. */
  /** Always null since 0148 (codes of the old kind deleted); the app's type still requires it. */
  old_codes_until: time.nullable(),
  error: z.string().nullable().optional(),
});

export const Passkey = z.looseObject({
  id: whole,
  name: z.string().nullable(),
  transports: z.string().nullable(),
  created_at: time,
  last_used: time.nullable(),
});
export const PasskeyList = z.looseObject({
  success: z.literal(true),
  available: z.boolean(),
  passkeys: z.array(Passkey),
  /** „Nur Passkey“ as chosen; it applies only while a passkey exists (`passkey_only_active`). */
  passkey_only: z.boolean().optional(),
  passkey_only_active: z.boolean().optional(),
});
export const PasskeyOnlyState = z.looseObject({
  success: z.literal(true),
  passkey_only: z.boolean(),
  passkey_only_active: z.boolean(),
});
/** The options go to WebAuthn (navigator.credentials) unchanged; their shape is defined by @simplewebauthn. */
export const PasskeyOptions = z.looseObject({ success: z.literal(true), options: z.record(z.string(), z.unknown()) });
export const PasskeyCreated = z.looseObject({
  success: z.literal(true),
  passkey: z.looseObject({ id: whole, name: z.string() }),
});
