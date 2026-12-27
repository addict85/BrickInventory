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

## Version 3: the server's origin

Versions 1 and 2 do not say which server a request is meant for. Version 3 signs the origin from `APP_BASE_URL`
as well. The server takes it from its own setting and not from the request: behind a proxy `Host` may be
anything, and a machine that passes requests on would send its own.

It is an offer, not a requirement, because an app may rightly reach the server under an address the server
does not know (a LAN address, a second name, no `APP_BASE_URL`). The server announces its origin to a signed-in
app (`token_info.request_proof_origin`), and the app signs version 3 only while that equals the address it uses.
After `request_proof_invalid` it falls back to version 2, so a changed `APP_BASE_URL` locks nobody out.

**Residual risk:** as long as version 2 is accepted, a machine in between can withhold the announcement and
pass on version 2. Version 3 protects a relayed proof only once the server refuses the older versions, and that
needs an answer for the addresses above. Until then the pinned server key is what keeps such a machine out.
