# ADR 0011: Device-bound tokens with signed requests

*[Deutsch](0011-request-signing.de.md) · English*

**Status:** accepted. **Scope:** `src/devices` (`requestProof.ts`, `deviceKey.ts`),
`src/account/deviceAuth`, Android `core-security`.

## Decision

The app signs in with a bearer token that is bound to a key in the keystore (TEE).
Every request carries a proof modelled on DPoP (RFC 9449): time, nonce, hash of the body,
from version 2 also the content type, signed with ECDSA. The server checks key, time window
(120 s) and nonce before the token counts. At registration a key attestation
proves that the key was created in the device.

## Reasons

- A copied token (backup, proxy log, device file) opens nothing without the keystore.
- The key is not bound to the screen lock: background synchronisation also signs while the
  device is locked.
- mTLS would be just as strong, but fails with proxies in front of the server and with self-hosting without an own CA.

## Consequences

Version 1 (without content type) stays until `request-proof-v1` in `compat.json` (sunset 2027-12-31);
as soon as `API_MIN_APP` reaches 3, the server itself rejects it. More: `docs/SECURITY-DESIGN.md`.
