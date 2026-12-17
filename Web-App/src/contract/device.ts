import { z } from 'zod';
import { type Route, time, Success, WITHOUT_BODY, CALLERS } from './base';

/** The steps the app puts behind its step guard (src/devices/deviceChallenge.ts). */
export const ACTIONS = ['voucher', 'admin', 'second_factor'] as const;
const Action = z.enum(ACTIONS);

export const StepChallenge = z.looseObject({
  success: z.literal(true),
  challenge: z.string(),
  /** Exactly this text is signed by the app (UTF-8, SHA256withECDSA). */
  message: z.string(),
  valid_until: time,
});

export const StepApproval = z.looseObject({
  success: z.literal(true),
  action: Action,
  valid_until: time,
});

/** The proof a bound app token carries on every request (src/devices/requestProof.ts). Not a zod schema: it is a
 * header, published once under components.headers; the server reads it with exactly these field patterns. */
export const REQUEST_PROOF = {
  header: 'X-Request-Proof',
  fields: {
    v: /^2$/,
    ts: /^\d{1,12}$/,
    nonce: /^[A-Za-z0-9_-]{16,64}$/,
    body: /^[A-Za-z0-9_-]{43}$/,
    sig: /^[A-Za-z0-9+/]{1,128}={0,2}$/,
  },
  /** Without `v` the proof is version 1, as released apps sign it. */
  optional: ['v'],
  description:
    'Required on every bearer request once the token family registered a request key (POST /api/v2/device/key ' +
    'with purpose "request"; logout excepted). Fields `v` (optional, `2`), `ts` (Unix seconds, within 120 s of ' +
    'the server clock), `nonce` (Base64url, once per family), `body` (SHA-256 of the exact body bytes, Base64url ' +
    'without padding) and `sig`: SHA256withECDSA (DER, Base64) of UTF-8 lines joined by "\\n". Without `v` ' +
    '(version 1): "BrickInventory-Request/1", method, path with query as on the request line, ts, nonce, body and ' +
    'the hex SHA-256 of the bearer token. With `v=2` the same after "BrickInventory-Request/2", followed by the ' +
    "request's Content-Type header, trimmed and lower-cased (empty without one). Each field once, in any order. " +
    'Missing: 401 request_proof_required; wrong, stale, replayed or for another body: 401 request_proof_invalid.',
} as const;

/** Base64 of the nonce; the app uses its bytes as the attestation challenge. */
export const KeyNonce = z.looseObject({ success: z.literal(true), nonce: z.string() });

export const routes = {
  /** Before the sign-in: the attestation challenge of a request key sent along with it (no token yet). */
  'POST /api/v2/auth/bind-nonce': {
    access: 'public',
    clients: CALLERS.appDevice,
    response: KeyNonce,
    secret: true,
    input: WITHOUT_BODY,
  },
  'POST /api/v2/device/key/nonce': {
    access: 'login',
    clients: CALLERS.appDevice,
    response: KeyNonce,
    secret: true,
    input: WITHOUT_BODY,
  },
  'POST /api/v2/device/key': {
    access: 'login',
    clients: CALLERS.appDevice,
    response: Success,
    /** `chain`: the certificates of the keystore key (Base64 DER, leaf first). `public_key` alone
     * is sent by older apps; without a chain the server rejects them with `device_key_attestation`.
     * `purpose`: `step` (default) for the step guard, `request` for the request key that signs every request
     * in the header `X-Request-Proof` from then on (docs/SICHERHEIT.md, "Gerätegebundene App-Tokens"). */
    input: z.strictObject({
      public_key: z.string().min(1).max(512).optional(),
      chain: z.array(z.string().min(1).max(8192)).min(1).max(8).optional(),
      purpose: z.enum(['step', 'request']).optional(),
    }),
  },
  'POST /api/v2/device/step/challenge': {
    access: 'login',
    clients: CALLERS.appDevice,
    response: StepChallenge,
    secret: true,
    input: z.strictObject({ action: Action }),
  },
  'POST /api/v2/device/step/approval': {
    access: 'login',
    clients: CALLERS.appDevice,
    response: StepApproval,
    secret: true,
    input: z.strictObject({ challenge: z.string().min(1).max(128), signature: z.string().min(1).max(512) }),
  },
} satisfies Record<string, Route>;
