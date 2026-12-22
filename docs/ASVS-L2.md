# Self-assessment against OWASP ASVS 4.0.3, Level 2

*[Deutsch](ASVS-L2.de.md) · English*

Subject: the web app (server, interface, operation with Compose and Caddy) and the API that the
Android app uses (`/api/v2`). The app itself is assessed in [`Android-App/docs/SECURITY.md`](../Android-App/docs/SECURITY.md)
against MASVS; where it belongs to the API (request signing, pinning), it is included here.

As of 20 Dec 2026, a **self-assessment**, not an external audit. Status:
**met** · **partial** (gap named) · **n/a** (not applicable, reason given).
Tests are named after their file under `Web-App/test/**/<name>.test.js`; Kotlin tests after their class.
The measures in detail: [`docs/SECURITY-DESIGN.md`](SECURITY-DESIGN.md).

## Summary

| Chapter | Status | Open points |
|---|---|---|
| V1 Architecture | met | – |
| V2 Authentication | partial | 2.1.7: password list offline (10,000 entries), no lookup of leaked passwords |
| V3 Sessions | partial | 3.3.2: default 4 h idle / 7 days maximum instead of 30 min / 12 h |
| V4 Access control | met | – |
| V5 Input, output | met | – |
| V6 Cryptography | partial | 6.4.1/6.4.2: data key without HSM/KMS on the same machine |
| V7 Errors, logging | met | – |
| V8 Data protection | met | – |
| V9 Communication | partial | 9.2.2: connection to PostgreSQL in the Docker network without TLS |
| V10 Malicious code | met | – |
| V11 Business logic | met | – |
| V12 Files | met | – |
| V13 API | met | – |
| V14 Configuration | met | – |

## V1 Architecture, design, threat model

| Req. | Status | Evidence |
|---|---|---|
| 1.1.2 Threat model | met | [`SECURITY-DESIGN.md`](SECURITY-DESIGN.md) (assets, attackers, measures, residual risks), [`security-flows.md`](security-flows.md) |
| 1.1.4 Decisions documented | met | ADRs in [`Web-App/docs/adr/`](../Web-App/docs/adr/), among them 0007 row security, 0011 request signing |
| 1.2.1–1.2.3 Services with least privilege, own accounts | met | separate DB roles (`postgres/app-role.sh`), the start refuses superuser and `BYPASSRLS` (`startup/database.ts`) — `roles-separation-db`, `db-role-db`, `system-role-web-db`, `system-role-jobs-db` |
| 1.4.1 Access enforced server-side in one place | met | contract per route (`access` in `src/contract`), RLS in PostgreSQL — `rls-coverage-db`, `foreign-account-all-routes-db` |
| 1.5.1 Input and output handled centrally | met | Zod contract in front of every route (`src/http/contractRouter.ts`), markup only via `setHtml()` (Biome `ui-markup.grit`) |
| 1.6.1 Key management described | met | [`Web-App/docs/ops/UPGRADE.md`](../Web-App/docs/ops/UPGRADE.md), section on the data key; `SECURITY-DESIGN.md` “Data at rest” |
| 1.8.1 Data classified | met | `SECURITY-DESIGN.md` “Assets”; app: table “secret” in `Android-App/INVARIANTS.md` |
| 1.14.1 Separation of components | met | web and jobs process separated (ADR 0010), `app`, `jobs`, `migration` and Caddy without root, every file system read-only (`read_only`); only the one-off permission services run as root — `compose-hardening` |

## V2 Authentication

| Req. | Status | Evidence |
|---|---|---|
| 2.1.1 at least 12 characters | met | `shared/password-rule.json` (`minChars: 12`), `src/account/credentials/passwordRule.ts` — `password-rule-db` |
| 2.1.2 up to 128 characters and more | met | upper limit 1024 characters (`PASSWORD_MAX_CHARS`) — `password-length` |
| 2.1.7 check against leaked passwords | **partial** | around 10,000 common passwords offline (`common-passwords.txt`); no lookup in a leak database, because the server should run without mandatory internet access |
| 2.1.9 no composition rules | met | only length and list |
| 2.2.1 protection against brute force | met | lock per address and name, daily limit, Caddy 120/min on sign-in paths — `login-lock-db`, `login-spraying-db`, `login-daily-limit-db`, `caddy-login-brake` |
| 2.2.3 notice on new access | met | notice emails (new access, passkey, password, 2FA) — `sign-in-notices-db` |
| 2.4.1 password hash | met | argon2id 64 MiB, t=3 (`ARGON2_COST`) — `password-argon2-db`, `admin-hash-rounds-db` |
| 2.5.1–2.5.4 recovery | met | one-time link with expiry, without revealing whether the account exists — `reset-link-expires-db`, `forgot-password-db`, `login-password-oracle-db` |
| 2.5.6 recovery without secret questions | met | only a link by email and recovery codes |
| 2.7 / 2.8 second factor | met | TOTP ±1 step, every step only once (`consumeStep`), passkeys; default for all accounts `REQUIRE_SECOND_FACTOR=all` — `second-factor-db`, `admin-second-factor-db`, `passkeys-db` |
| 2.10.1–2.10.4 service accounts | met | DB passwords as Docker secrets (`*_FILE`), the start refuses example values — `start-bans` |

## V3 Sessions

| Req. | Status | Evidence |
|---|---|---|
| 3.1.1 no session in the URL | met | cookie or `Authorization`; Caddy does not log the query (`Caddyfile`, `log`) |
| 3.2.1 new session at sign-in | met | `req.session.regenerate` (`src/account/http/login.ts`) — `session-cookie-db` |
| 3.2.3 storage | met | session ID only as SHA-256 in the database — `session-id-hashed-db` |
| 3.3.1 sign-out ends the session server-side | met | `session_remove()`, token revocation — `auth-sessions-db`, `token-revocation-db` |
| 3.3.2 re-authentication after a time | **partial** | default `SESSION_IDLE_MINUTES=240`, `SESSION_MAX_HOURS=168` (`src/infra/config.ts`), configurable; app tokens live longer but are bound to the device and rotate — `session-idle-db`, `session-max-duration`, `token-family-db` |
| 3.3.4 active sessions visible and terminable | met | session and device list in the account — `browser-sessions-db` |
| 3.4.1–3.4.5 cookie attributes | met | `__Host-bim.sid`, `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/` (`src/http/sessionCookie.ts`) — `session-cookie-db` |
| 3.5.2 / 3.5.3 tokens | met | app token rotates, the family is revoked on reuse; requests signed with a keystore key (ADR 0011) — `token-family-db`, `request-proof-db`, `RequestKeyBindingTest` |
| 3.7.1 step-up before sensitive steps | met | `requireStepUp()` (`src/account/http/stepUp.ts`) — `step-up-db`, `mass-deletion-step-up-db` |

## V4 Access control

| Req. | Status | Evidence |
|---|---|---|
| 4.1.1 / 4.1.3 server-side, least privilege | met | RLS with account proof (`prove_account`, ADR 0007) — `account-proof-db`, `rls-coverage-db` |
| 4.1.5 failing securely | met | without proof a query sees no row (policy), not all of them |
| 4.2.1 IDOR | met | every route against another account — `idor-matrix-db`, `foreign-account-all-routes-db`, `entry-foreign-delete-db` |
| 4.2.2 CSRF | met | `onlyOwnOrigin` and `SameSite=Strict` (`src/http/origin.ts`) — `origin` |
| 4.3.1 administration with a second factor | met | mandatory for administrators, also with `admins` — `admin-second-factor-db` |
| 4.3.2 no directory listing | met | files only via routes with a check (`routes/dataFiles.ts`) — `media-auth`, `files-inbound-lock-db` |

## V5 Input, output, injection

| Req. | Status | Evidence |
|---|---|---|
| 5.1.1 parameter pollution | met | repeated query parameter → 400 `input_invalid` (`checkInput()`) — `input-contract-db` |
| 5.1.2 mass assignment | met | `z.strictObject` in the contract; the server rejects unknown fields — `input-contract-db` |
| 5.1.3 / 5.1.4 allow lists, types | met | Zod schemas per route (`src/contract/*.ts`) |
| 5.2.1 / 5.3.3 output in the browser | met | tagged template `html`, Trusted Types, CSP without `unsafe-inline` (`startup/app.ts`) — `xss-views-browser`, `trusted-types-browser`, `frontend-escaping` |
| 5.2.6 SSRF | met | https only, host list per hop (`src/infra/fetch.ts`, `foreignAddresses.ts`) — `redirects`, `fetch-helper` |
| 5.3.4 SQL | met | only bound parameters; SQL only in repositories (Biome `sql-in-repositories.grit`) |
| 5.3.8 operating system commands | met | no `exec` in the request path; DB roles without `pg_execute_server_program` |
| 5.5.2 XML without external entities | met | own reader without DTD (`src/wanted/wantedParser.ts`) — `wanted-xml-reader` |

## V6 Cryptography

| Req. | Status | Evidence |
|---|---|---|
| 6.1.1 / 6.1.2 sensitive data encrypted | met | TOTP secrets, voucher numbers and PINs (`src/vouchers/repository/vouchers.ts`) and voucher PDFs under the data key — `secrets-encrypted-db` |
| 6.2.1 / 6.2.5 proven algorithms | met | AES-256-GCM with a context per purpose (`src/infra/secret.ts`) |
| 6.3.1 randomness | met | `crypto.randomBytes` for keys, IVs, tokens |
| 6.4.1 / 6.4.2 key management | **partial** | data key as a Docker secret or a file in `keys/`, key rotation possible — `secret-rotation`; no HSM/KMS: whoever takes over the machine has the key (residual risk in `SECURITY-DESIGN.md`) |

## V7 Errors and logging

| Req. | Status | Evidence |
|---|---|---|
| 7.1.1 / 7.1.2 no secrets in the log | met | Caddy removes `Authorization`, `Cookie`, `X-Request-Proof`, query; Postgres with `log_parameter_max_length=0` |
| 7.1.3 / 7.2.1 security events | met | sign-in log, administration log (`sys_admin_log_write`) — `login-log-db`, `admin-takeover-db` |
| 7.3.1 log injection | met | a line break becomes `⏎` (`src/infra/log.ts`) |
| 7.3.3 log protected | met | `admin_log` without UPDATE/DELETE for app roles, retention one year (`admin_log_cleanup()`) |
| 7.4.1 generic error message | met | `internal_error` with `request_id`, text only in the log (`publicError()`) — `route-error-responses`, `error-log-texts` |

## V8 Data protection

| Req. | Status | Evidence |
|---|---|---|
| 8.1.1 no caching | met | `Cache-Control: no-store` as the default (`startup/app.ts`) |
| 8.2.2 browser storage | met | session only in the `HttpOnly` cookie; browser storage only via `core/storage.js` (Biome `ui-storage.grit`) |
| 8.3.1 sensitive data not in the URL | met | share token in the fragment, app link with a sealed `h=` instead of a token (`Web-App/docs/sharing.md`, `Android-App/docs/APP-LINKS.md`) |
| 8.3.2 export and deletion | met | data export, “Delete all data”, delete account — `data-export-zip-db`, `account-delete-traces-db` |
| 8.3.4 privacy policy | met | [`PRIVACY.md`](../PRIVACY.md) |

## V9 Communication

| Req. | Status | Evidence |
|---|---|---|
| 9.1.1 TLS for every connection from outside | met | Caddy (ACME or own CA), port 80 only redirects; HSTS — `hsts` |
| 9.1.2 / 9.1.3 current TLS versions | met | Caddy default (TLS 1.2 and 1.3) |
| 9.2.1 outbound only verified TLS | met | `src/infra/fetch.ts` https only; app: pinning of the own CA — `NetworkSecurityTest`, `CertificatePinTest` |
| 9.2.2 internal connections encrypted | **partial** | app ↔ PostgreSQL in the internal Docker network without TLS; the database port is not published (`compose.yaml`) |

## V10 Malicious code

| Req. | Status | Evidence |
|---|---|---|
| 10.2.x source code analysis | met | CodeQL, Trivy, OSV-Scanner (`.github/workflows/security.yml`) |
| 10.3.1 / 10.3.2 updates and integrity | met | signed images (cosign, SLSA, SBOM, `scripts/ops/check-image.sh`), app only via Google Play, actions pinned by SHA, zizmor |
| 10.3.3 subdomain takeover | n/a | one self-hosted host, no subdomains of the project |

## V11 Business logic

| Req. | Status | Evidence |
|---|---|---|
| 11.1.2 / 11.1.4 limits against abuse | met | throttles per account and address, quotas for third-party APIs (`src/http/apiThrottle.ts`, `src/externalSources/apiQuota.ts`) — `rate-limit-shared-db` |
| 11.1.6 concurrency | met | `If-Match` with a version, idempotency key — `edit-precondition-db`, `idempotency-db` |

## V12 Files

| Req. | Status | Evidence |
|---|---|---|
| 12.1.1 size limits | met | `FORM_LIMITS`, a separate limit per kind (`src/http/fileUpload.ts`) — `upload-limits-db`, `form-limits-db` |
| 12.2.1 file type from the content | met | magic bytes (PDF, PNG, JPEG) instead of the extension — `upload-limits-db` |
| 12.3.1 path manipulation | met | name from the server, never from the client — `upload-path` |
| 12.4.1 storage outside the web root | met | `data/` only via routes with a check — `media-auth` |
| 12.5.2 delivery without execution | met | `Content-Security-Policy: sandbox; default-src 'none'` for files and the image proxy — `guest-image-proxy-db` |
| 12.6.1 SSRF via file addresses | met | image proxy only for catalogue addresses — `image-cache-source-db`, `image-proxy-cap` |

## V13 API

| Req. | Status | Evidence |
|---|---|---|
| 13.1.1 same encoding | met | JSON, one contract for browser and app (ADR 0012, `docs/openapi-v2.json`) |
| 13.1.3 no secrets in URLs | met | see 3.1.1, 8.3.1 |
| 13.2.1 only allowed methods | met | only the method and path named in the contract (`src/http/contractRouter.ts`); otherwise 404 |
| 13.2.2 schema validation | met | Zod in front of every route — `input-contract-db` |
| 13.2.3 CSRF with cookies | met | see 4.2.2 |
| 13.2.5 content type | met | bodies only read as `application/json` (`express.json`, `src/account/http/requestLimits.ts`), anything else yields an empty body and 400 |
| 13.2.6 response headers | met | `Content-Type` with charset, `nosniff` |
| 13.4.x GraphQL | n/a | no GraphQL interface |

## V14 Configuration

| Req. | Status | Evidence |
|---|---|---|
| 14.1.1 repeatable build | met | `npm ci`, lockfiles, Gradle lockfiles; images from the CI |
| 14.2.1 / 14.2.2 current dependencies | met | Dependabot, Trivy, `npm audit signatures` (`web-ci.yml`) |
| 14.2.3 SRI | n/a | no content from third-party servers; everything from `public/vendor` |
| 14.3.2 no debug in production | met | start bans (`startBans()`), version only for administrators — `start-bans`, `start-page-renderer-db` |
| 14.4.1–14.4.7 security headers | met | CSP, `nosniff`, `X-Frame-Options`, `Referrer-Policy`, HSTS (with `HSTS_PRELOAD`), also on Caddy's own responses — `hsts`, `csp-report` |
| 14.5.1 / 14.5.3 host and origin | met | `onlyOwnHost` (421 `foreign_host`), no CORS header — `origin`, `security-server-limits-db` |

## What would remain to do

1. **2.1.7:** optional lookup in a leak database with k-anonymity (hash prefix), can be switched off
   for servers without internet.
2. **3.3.2:** lower the defaults to 30 min idle and 12 h maximum, or offer them as a profile;
   today a deliberate trade-off for a home network.
3. **6.4:** data key optionally from an external key service (e.g. Vault, cloud KMS).
4. **9.2.2:** TLS to PostgreSQL for installations that run the database on another host.
