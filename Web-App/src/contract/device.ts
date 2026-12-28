import { z } from 'zod';
import { type Route, time, WITHOUT_BODY, CALLERS } from './base';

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
    v: /^[23]$/,
    ts: /^\d{1,12}$/,
    nonce: /^[A-Za-z0-9_-]{16,64}$/,
    body: /^[A-Za-z0-9_-]{43}$/,
    sig: /^[A-Za-z0-9+/]{1,128}={0,2}$/,
  },
  /** Without `v` the proof is version 1, as released apps sign it. */
  optional: ['v'],
  description:
    'Required on every bearer request once the token family registered a request key (POST /api/v2/device/key ' +
    'with purpose "request"; logout excepted). Fields `v` (optional, `2` or `3`), `ts` (Unix seconds, within 120 s of ' +
    'the server clock), `nonce` (Base64url, once per family), `body` (SHA-256 of the exact body bytes, Base64url ' +
    'without padding) and `sig`: SHA256withECDSA (DER, Base64) of UTF-8 lines joined by "\\n". Without `v` ' +
    '(version 1): "BrickInventory-Request/1", method, path with query as on the request line, ts, nonce, body and ' +
    'the hex SHA-256 of the bearer token. With `v=2` the same after "BrickInventory-Request/2", followed by the ' +
    "request's Content-Type header, trimmed and lower-cased (empty without one). With `v=3` the same after " +
    '"BrickInventory-Request/3", followed by that header and the server\'s origin: only for an account\'s token, and ' +
    'only while the address the client uses equals `token_info.request_proof_origin` of GET /api/v2/auth/me. ' +
    'Each field once, in any order. ' +
    'Missing: 401 request_proof_required; wrong, stale, replayed or for another body: 401 request_proof_invalid.',
} as const;

/** Base64 of the nonce; the app uses its bytes as the attestation challenge. */
export const KeyNonce = z.looseObject({ success: z.literal(true), nonce: z.string() });

/** `id`: hex SHA-256 of "brickinventory-server-proof-id:v1:" and the hex SHA-256 of the app token; `nonce`: 32 random
 * bytes, Base64url. An unknown id gets a proof that fits no token (src/account/deviceAuth/serverProof.ts). */
const ServerProofRequest = z.strictObject({
  id: z.string().regex(/^[0-9a-f]{64}$/),
  nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

/** `spki`: Base64 SHA-256 of the key of the server's own certificate; `proof`: Base64 HMAC-SHA256 under the bytes of
 * the token's SHA-256 over the lines "brickinventory-server-proof:v1", nonce, host, port and spki. */
export const ServerProof = z.looseObject({ success: z.literal(true), spki: z.string(), proof: z.string() });

/** Why the server did not accept the attestation of a request or step-up key. `reason`: no_attestation, software_key,
 * bootloader_unlocked, boot_unverified, foreign_app, unknown_root, revoked, patch_level, expired, challenge,
 * server_not_ready or invalid; more may follow, so a client decides by `permanent`: true means that trying again on
 * this device cannot help. */
export const AttestationRefusal = z.looseObject({ reason: z.string(), permanent: z.boolean() });

/** The app reads the refusal into this shape too: with `device_key_attestation`, `attestation` says whether trying
 * again can help. `attested`: false when the key was bound without attestation (REQUEST_KEY_WITHOUT_ATTESTATION);
 * nullable because older servers do not send it. */
export const KeyDeposit = z.looseObject({
  success: z.boolean(),
  attested: z.boolean().nullable().optional(),
  attestation: AttestationRefusal.optional(),
});

export const routes = {
  /** Before the sign-in: the attestation challenge of a request key sent along with it (no token yet). */
  'POST /api/v2/auth/bind-nonce': {
    access: 'public',
    clients: CALLERS.appDevice,
    response: KeyNonce,
    secret: true,
    input: WITHOUT_BODY,
  },
  // Public: the app sends no token over a connection it does not trust yet, only a hash that names one.
  'POST /api/v2/auth/server-proof': {
    access: 'public',
    clients: CALLERS.appDevice,
    response: ServerProof,
    secret: true,
    input: ServerProofRequest,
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
    response: KeyDeposit,
    /** `chain`: the keystore key's certificates (Base64 DER, leaf first); a device that cannot attest sends the key's
     * own certificate alone, which the server binds only where the operator allows it. Older apps without it are refused
     * with `device_key_attestation`. `purpose` `request` registers the key that signs `X-Request-Proof`. */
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
