# Security flows at a glance

*[Deutsch](security-flows.de.md) · English*

Four flows in which access is created, as diagrams. Every step names the file it is in
(paths under `Web-App/` or `Android-App/`). Threat model, limits and residual risks:
[`SECURITY-DESIGN.md`](SECURITY-DESIGN.md). As of 16 Dec 2026.

## 1. Sign-in in the browser (password, TOTP, passkey)

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant S as Server
    participant DB as PostgreSQL
    B->>S: POST /api/v2/auth/login {username, password}
    S->>DB: loginAllowed(): lock per address, per address+name, per account (known browser: device cookie)
    alt locked
        S-->>B: 429 too_many_failed_attempts
    end
    S->>S: password against argon2id (also for unknown names, same time)
    alt second factor on, unknown name or daily limit
        S-->>B: 401 second_factor_required (+ passkey: true)
        B->>S: POST /api/v2/auth/login {…, code} or {…, passkey}
        S->>S: checkSecondFactor(): TOTP or passkey of this account
    end
    S->>DB: loginSucceeded(): this browser (device cookie) counts as known for 30 days
    S->>S: session.regenerate() (new session ID), session version
    S-->>B: Set-Cookie session (httpOnly, SameSite=Strict, Secure behind TLS)
    Note over B,S: Passkey alone: POST /auth/passkey/login/options,<br/>then /auth/passkey/login → the same session
```

- Route and response: `routes/auth.ts` (`postAuthLogin`, `postAuthPasskeyLogin`, `signedInResponses`).
- Check: `src/account/login/loginCheck.ts` (`checkCredentials`, `askForCode`, `checkSecondFactor`).
- Throttles and daily limit: `src/account/credentials/loginLimiter.ts` (`loginAllowed`, `loginFailed`, `_dayKey`).
- Session: `src/account/http/login.ts` (`establishSession`, `saveNewSession`).
- A plain password yields for the app only a token with scope `app` (`postAuthLogin`).

## 2. Pairing the Android app via QR code and certificate pin

```mermaid
sequenceDiagram
    autonumber
    participant W as Browser (signed in)
    participant S as Server
    participant A as Android app
    W->>S: POST /api/v2/auth/qr-token (session only, with step-up)
    S-->>W: {token: "bim:<nonce>", url, fp, leaf} (5 min)
    W->>A: QR code (photographed)
    A->>A: fp = SPKI SHA-256 of the internal CA, leaf = server key
    A->>S: TLS connection: chain must carry fp, leaf = leaf
    Note over A,S: Mismatch → CODE_MISMATCH, abort.<br/>Match → fp becomes the fixed pin.
    A->>S: POST /api/v2/auth/qr-login {token, label}
    S-->>A: {pickup, code (6 digits)}
    A->>A: shows the confirmation code
    W->>S: GET /auth/qr-pairing/:id, the owner types in the code
    W->>S: POST /auth/qr-pairing/:id/confirm {code}
    A->>S: POST /auth/qr-login/collect {pickup} (polls every few seconds)
    S-->>A: {token, key_nonce} – token scope app, no session
```

- Server: `routes/auth/qr.ts`, `src/account/deviceAuth/qrPairing.ts` (only SHA-256 of nonce, pickup value
  and code in the database; three failed attempts), `src/account/login/loginFlow.ts` (`fp`, `leaf` only via TLS),
  `src/infra/tlsRoot.ts` (`fp` = SPKI SHA-256, Base64).
- App: `feature-login/…/login/ui/QrLogin.kt` (format, `fp`/`leaf` only with `https://`),
  `core-security/…/security/PinTrust.kt` (`checkCodeLeaf`, `chainMatchesPin`, `carriesPin`),
  `core-security/…/security/CertificateCode.kt`.
- A pin on a private root does not check revocation lists (`isRevocationEnabled = false` in
  `chainMatchesPin`); see SECURITY-DESIGN.md, “Android: resilience”.

## 3. Device token and signed requests

```mermaid
sequenceDiagram
    autonumber
    participant A as Android app
    participant K as Keystore (TEE)
    participant S as Server
    A->>S: POST /api/v2/auth/bind-nonce
    S-->>A: nonce (time, random, HMAC; 10 min, no state)
    A->>K: create request key EC P-256,<br/>attestation challenge = nonce
    K-->>A: certificate chain (key attestation)
    A->>S: POST /api/v2/auth/login {…, request_key: {chain}}
    S->>S: password/factor, new token family;<br/>attestedKey(): Google root, package, signing certificate, revocation list,<br/>challenge = valid bind-nonce; key bound to the family
    S-->>A: token, request_key_bound: true
    Note over A,S: Without binding (older app, chain does not hold): as before<br/>POST /device/key/nonce, then /device/key {purpose: request} ≤ 10 min
    loop every request with a bearer token
        A->>K: sign "BrickInventory-Request/2", method, target, ts, nonce,<br/>SHA-256(body), SHA-256(token), Content-Type
        A->>S: Authorization: Bearer …, X-Request-Proof: v=2;ts;nonce;body;sig
        S->>S: signature, ±120 s, nonce only once, body digest
    end
    A->>S: POST /api/v2/auth/rotate-token (also signed)
    S-->>A: new token; the old one valid for at most 5 min
```

- Check: `src/devices/requestProof.ts` (`checkRequestProof`, `proofMessage`, `depositRequestKey`),
  reading the header: `src/account/http/requestProof.ts`, body: `src/http/bodyDigest.ts`.
- Nonce and deadline: `src/devices/deviceChallenge.ts` (`newNonce`, `KEY_DEADLINE_S`), routes
  `routes/api/device.ts`; exchange `routes/auth.ts` (`postAuthRotateToken`),
  `src/account/deviceAuth/deviceToken.ts` (`rotateToken`, `OVERLAP_MS`).
- App: `core-security/…/security/RequestKey.kt` (without an unlock condition, so that background work
  can sign), `core-network/…/network/util/RequestProof.kt`.
- Binding at sign-in: `bindNonce`/`bindAtSignIn` in `src/devices/requestProof.ts`, called in
  `signedInResponses()` (`routes/auth.ts`); app: `RequestBindingImpl.chainForSignIn()` (core-data-remote),
  `AccountRepositoryImpl.login()`.
- Version 3 adds the server's origin as the last line; the app uses it when `GET /auth/me` announces
  exactly the address it is connected to (`proofOrigin()`, `token_info.request_proof_origin`).
  App: `ProofOrigin` (`RequestProof.kt`), filled by `AccountRepositoryImpl.getMe()`; a guest share stays on version 2.
- A family without a key stays valid unsigned until `REQUEST_PROOF_REQUIRED_FROM` takes effect
  (without a value from 2027-02-01 in every mode except `NODE_ENV=test`, can be switched off with `off`; tokens created in the browser end after `WEB_TOKEN_MAX_DAYS` anyway, default 30 days); the administration counts them
  (`GET /api/v2/admin/request-binding`).

## 4. Share link, mail code and guest session

```mermaid
sequenceDiagram
    autonumber
    participant O as Owner
    participant S as Server
    participant M as Mail
    participant G as Guest (browser or app)
    O->>S: POST /api/v2/shares {recipient, views, duration} (with step-up)
    S->>S: token random, stored only as a hash
    S->>M: link …/share#t=<token>[&fp=…] (token in the fragment)
    M->>G: invitation
    G->>S: POST /api/v2/share/open {token}
    S->>M: 8-digit code to the address of the share (15 min)
    Note over S: Response always {sent: true}, also for unknown tokens
    G->>S: POST /api/v2/share/confirm {token, code} (at most 5 attempts)
    S->>S: guest session: secret random, stored only as a hash
    S-->>G: Web: cookie __Host-bim.share (encrypted, httpOnly, Strict)<br/>App: guest_token for Authorization: Share …
    loop every read request
        G->>S: GET /api/v2/share/…
        S->>S: guestSession(): idle 30 days, revocation/expiry → 410, view allowed?, budget
        S->>S: query under the database's prove_share()
    end
```

- Owner: `routes/api/shares.ts`, `src/shares/owner.ts` (`shareLink`, `sendInvite`).
- Guest: `routes/api/shareGuest.ts`, `src/shares/guest.ts` (`openShare`, `confirmShare`, `guestSession`),
  deadlines in `src/shares/rules.ts` (`CODE_TTL_MS`, `CODE_ATTEMPTS`, `SESSION_IDLE_MS`).
- Edge: `src/shares/http/guestGuard.ts` (cookie with `encryptCookie`, `Authorization: Share`,
  `asWebRequest` with the guest source instead of an account).
