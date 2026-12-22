# Self-assessment against OWASP ASVS 4.0.3, Level 2

*[Deutsch](ASVS-L2.de.md) · English*

Subject: the web app (server, interface, operation with Compose and Caddy) and the API that the
Android app uses (`/api/v2`). The app itself is assessed in [`Android-App/docs/SECURITY.md`](../Android-App/docs/SECURITY.md)
against MASVS; where it belongs to the API (request signing, pinning), it is included here.

As of 22 Dec 2026, a **self-assessment**, not an external audit.

**Rule for the evidence:** every item names a path that checks it, not a description.

- **T**: a test that checks behaviour (`Web-App/test/…`, Kotlin tests under `Android-App/…/src/test`).
- **W**: a tool rule that turns the CI red (Biome Grit rule, dependency-cruiser, workflow step).
- **D**: only for the documentation duties from V1 (threat model, decisions, classification,
  privacy policy). There the document itself is the subject; there is no test for it.

Status: **met** · **partial** (gap named) · **open** (measure in place, but without a test or rule
that holds it) · **n/a** (not applicable, reason given). The measures in detail:
[`docs/SECURITY-DESIGN.md`](SECURITY-DESIGN.md).

## Summary

| Chapter | Status | Open or partial items |
|---|---|---|
| V1 Architecture | met | – |
| V2 Authentication | partial | 2.1.7: password list offline, no lookup of leaked passwords |
| V3 Sessions | partial | 3.3.2: default 4 h idle / 7 days maximum instead of 30 min / 12 h |
| V4 Access control | met | – |
| V5 Input, output | partial | 5.3.8: `child_process` in the request path without a tool rule |
| V6 Cryptography | partial | 6.3.1 without a rule against `Math.random`; 6.4.1/6.4.2 without HSM/KMS |
| V7 Errors, logging | met | – |
| V8 Data protection | met | – |
| V9 Communication | partial | 9.1.2/9.1.3 without a test of the TLS versions; 9.2.2 PostgreSQL in the Docker network without TLS |
| V10 Malicious code | met | – |
| V11 Business logic | met | – |
| V12 Files | met | – |
| V13 API | met | – |
| V14 Configuration | met | – |

Paths from the root of the repository; `t/` stands for `Web-App/test/`, `b/` for `Web-App/biome/`.

## V1 Architecture, design, threat model

| Req. | Status | Kind | Evidence |
|---|---|---|---|
| 1.1.2 Threat model | met | D | `docs/SECURITY-DESIGN.md`, `docs/security-flows.md` |
| 1.1.4 Decisions documented | met | D | `Web-App/docs/adr/` |
| 1.2.1–1.2.3 Services with least privilege | met | T | `t/db/roles-separation-db.test.js`, `t/db/db-role-db.test.js`, `t/db/system-role-web-db.test.js`, `t/db/system-role-jobs-db.test.js` |
| 1.4.1 Access enforced server-side in one place | met | T | `t/db/rls-coverage-db.test.js`, `t/security/foreign-account-all-routes-db.test.js` |
| 1.5.1 Input and output handled centrally | met | T, W | `t/contract/input-contract-db.test.js`; `b/ui-markup.grit`, `b/ui-raw-html.grit`, `b/thin-routes.grit` |
| 1.6.1 Key management described | met | D, T | `Web-App/docs/ops/UPGRADE.md#datenschluessel-secret`; `t/ops/compose-secrets.test.js`, `t/ops/secrets-set-up.test.js` |
| 1.8.1 Data classified | met | D | `docs/SECURITY-DESIGN.md` “Assets”, `Android-App/INVARIANTS.md` |
| 1.14.1 Separation of components | met | T, W | `t/ops/compose-hardening.test.js`; `Web-App/.dependency-cruiser.cjs` (`npm run deps`) |

## V2 Authentication

| Req. | Status | Kind | Evidence |
|---|---|---|---|
| 2.1.1 at least 12 characters | met | T | `t/login/password-rule-db.test.js` |
| 2.1.2 up to 128 characters and more | met | T | `t/login/password-length.test.js` |
| 2.1.7 check against leaked passwords | **partial** | T | `t/login/password-rule-db.test.js` (list of around 10,000 common passwords, offline); no lookup in a leak database, because the server should run without mandatory internet access |
| 2.1.9 no composition rules | met | T, W | `t/login/password-rule-db.test.js`; `b/password-check.grit` (one place of checking) |
| 2.2.1 protection against brute force | met | T | `t/login/login-lock-db.test.js`, `t/login/login-spraying-db.test.js`, `t/login/login-daily-limit-db.test.js`, `t/ops/caddy-login-brake.test.js` |
| 2.2.3 notice on new access | met | T | `t/login/sign-in-notices-db.test.js` |
| 2.4.1 password hash | met | T | `t/login/password-argon2-db.test.js`, `t/account/admin-hash-rounds-db.test.js` |
| 2.5.1–2.5.4 recovery | met | T | `t/login/reset-link-expires-db.test.js`, `t/login/forgot-password-db.test.js`, `t/login/login-password-oracle-db.test.js` |
| 2.5.6 without secret questions | met | T | `t/login/forgot-password-db.test.js` (link only), `t/login/second-factor-db.test.js` (recovery codes) |
| 2.7 / 2.8 second factor | met | T | `t/login/second-factor-db.test.js`, `t/account/admin-second-factor-db.test.js`, `t/login/passkeys-db.test.js`; `REQUIRE_SECOND_FACTOR=admins` only when confirmed: `t/ops/protection-off.test.js` |
| 2.10.1–2.10.4 service accounts | met | T | `t/ops/compose-secrets.test.js`, `t/ops/start-bans.test.js` |

## V3 Sessions

| Req. | Status | Kind | Evidence |
|---|---|---|---|
| 3.1.1 no session in the URL | met | T | `t/ops/caddy-access-log.test.js` (no query, no credentials in the log), `t/session/session-cookie-db.test.js` |
| 3.2.1 new session at sign-in | met | T | `t/session/session-cookie-db.test.js` |
| 3.2.3 storage | met | T | `t/session/session-id-hashed-db.test.js` |
| 3.3.1 sign-out ends the session server-side | met | T | `t/session/auth-sessions-db.test.js`, `t/session/token-revocation-db.test.js` |
| 3.3.2 re-authentication after a time | **partial** | T | `t/session/session-idle-db.test.js`, `t/session/session-max-duration.test.js`, `t/session/token-family-db.test.js`; default 240 min / 168 h, configurable |
| 3.3.4 active sessions visible and terminable | met | T | `t/session/browser-sessions-db.test.js` |
| 3.4.1–3.4.5 cookie attributes | met | T | `t/session/session-cookie-db.test.js`; `COOKIE_SECURE=0` only when confirmed: `t/ops/protection-off.test.js` |
| 3.5.2 / 3.5.3 tokens | met | T | `t/session/token-family-db.test.js`, `t/devices/request-proof-db.test.js`, `t/devices/request-proof-required-db.test.js`, `Android-App/core-data-remote/src/test/java/ch/brickinventoryapp/dataremote/RequestKeyBindingTest.kt` |
| 3.7.1 step-up before sensitive steps | met | T | `t/login/step-up-db.test.js`, `t/login/mass-deletion-step-up-db.test.js` (every final deletion, also from the app) |

Device binding: an app token without a request key (app before request signing, device without key
attestation, token created in the browser) is valid until `REQUEST_PROOF_REQUIRED_FROM` (default 2027-02-01),
afterwards only in the ten minutes after sign-in — `t/devices/request-proof-required-db.test.js`.
`off` starts in production only when confirmed — `t/ops/protection-off.test.js`.

## V4 Access control

| Req. | Status | Kind | Evidence |
|---|---|---|---|
| 4.1.1 / 4.1.3 server-side, least privilege | met | T | `t/account/account-proof-db.test.js`, `t/db/rls-coverage-db.test.js` |
| 4.1.5 failing securely | met | T | `t/account/account-proof-db.test.js` (no row without proof) |
| 4.2.1 IDOR | met | T | `t/security/idor-matrix-db.test.js` (every contract route with a path parameter), `t/security/foreign-account-all-routes-db.test.js`, `t/security/entry-foreign-delete-db.test.js`, `t/shares/share-end-other-process-db.test.js` |
| 4.2.2 CSRF | met | T | `t/security/origin.test.js` |
| 4.3.1 administration with a second factor | met | T | `t/account/admin-second-factor-db.test.js` |
| 4.3.2 no directory listing | met | T | `t/security/media-auth.test.js`, `t/security/files-inbound-lock-db.test.js` |

## V5 Input, output, injection

| Req. | Status | Kind | Evidence |
|---|---|---|---|
| 5.1.1 parameter pollution | met | T | `t/contract/input-contract-db.test.js` |
| 5.1.2 mass assignment | met | T | `t/contract/input-contract-db.test.js` |
| 5.1.3 / 5.1.4 allow lists, types | met | T | `t/contract/input-contract-db.test.js`, `t/security/parser-fuzz.test.js` |
| 5.2.1 / 5.3.3 output in the browser | met | T, W | `t/security/xss-views-browser.test.js`, `t/security/trusted-types-browser.test.js`, `t/ui/frontend-escaping.test.js`; `b/ui-markup.grit`, `b/ui-raw-html.grit`, `b/ui-url-attributes.grit` |
| 5.2.6 SSRF | met | T, W | `t/clients/redirects.test.js`, `t/clients/fetch-helper.test.js`; `b/outbound-http.grit` |
| 5.3.4 SQL | met | W | `b/sql-in-repositories.grit` |
| 5.3.8 operating system commands | **partial** | T | `t/db/db-role-db.test.js` (no `pg_execute_server_program`); no rule holds that the request path uses no `child_process` |
| 5.5.2 XML without external entities | met | T | `t/wanted/wanted-xml-reader.test.js`, `t/security/parser-fuzz.test.js` |

## V6 Cryptography

| Req. | Status | Kind | Evidence |
|---|---|---|---|
| 6.1.1 / 6.1.2 sensitive data encrypted | met | T | `t/security/secrets-encrypted-db.test.js` |
| 6.2.1 / 6.2.5 proven algorithms | met | T | `t/security/secret-context-db.test.js`, `t/security/secret-tag-length.test.js` |
| 6.3.1 randomness | **open** | – | `crypto.randomBytes` for keys, IVs and tokens, but no rule that forbids `Math.random` in the server code |
| 6.4.1 / 6.4.2 key management | **partial** | T | `t/security/secret-rotation.test.js`, `t/ops/compose-secrets.test.js` (Docker secret as the default), `t/ops/protection-off.test.js` (key in the data volume only when confirmed); no HSM/KMS |

## V7 Errors and logging

| Req. | Status | Kind | Evidence |
|---|---|---|---|
| 7.1.1 / 7.1.2 no secrets in the log | met | T | `t/ops/caddy-access-log.test.js`, `t/ops/compose-hardening.test.js` (`log_parameter_max_length=0`) |
| 7.1.3 / 7.2.1 security events | met | T | `t/login/login-log-db.test.js`, `t/account/admin-takeover-db.test.js` |
| 7.3.1 log injection | met | T | `t/ops/error-log-texts.test.js` |
| 7.3.3 log protected | met | T | `t/db/db-role-db.test.js` (`admin_log` without UPDATE/DELETE) |
| 7.4.1 generic error message | met | T | `t/security/route-error-responses.test.js`, `t/ops/error-log-texts.test.js` |

## V8 Data protection

| Req. | Status | Kind | Evidence |
|---|---|---|---|
| 8.1.1 no caching | met | T | `t/security/headers-every-response-db.test.js` (`no-store` on API and `/data`) |
| 8.2.2 browser storage | met | W | `b/ui-storage.grit` |
| 8.3.1 sensitive data not in the URL | met | T | `t/shares/shares-db.test.js` (token in the fragment, GET consumes nothing), `Android-App/app/src/test/java/ch/brickinventoryapp/app/AppLinkNavigationTest.kt` |
| 8.3.2 export and deletion | met | T | `t/management/data-export-zip-db.test.js`, `t/account/account-delete-traces-db.test.js` |
| 8.3.4 privacy policy | met | D | `PRIVACY.md` |

## V9 Communication

| Req. | Status | Kind | Evidence |
|---|---|---|---|
| 9.1.1 TLS for every connection from outside | met | T | `t/security/hsts.test.js`, `t/security/headers-every-response-db.test.js`, `t/ops/caddy-upstream.test.js` |
| 9.1.2 / 9.1.3 current TLS versions | **open** | – | Caddy's default (TLS 1.2 and 1.3); no test that pins the versions |
| 9.2.1 outbound only verified TLS | met | T | `t/clients/fetch-helper.test.js`, `Android-App/core-data/src/test/java/ch/brickinventoryapp/data/NetworkSecurityTest.kt`, `Android-App/core-security/src/test/java/ch/brickinventoryapp/security/CertificatePinTest.kt` |
| 9.2.2 internal connections encrypted | **partial** | T | `t/ops/protection-off.test.js` (remote database without `verify-full` only when confirmed); in the Docker network without TLS, the port is not published |

## V10 Malicious code

| Req. | Status | Kind | Evidence |
|---|---|---|---|
| 10.2.x source code analysis | met | W | `.github/workflows/security.yml` (CodeQL, Trivy, OSV-Scanner, zizmor), `.github/codeql/codeql-config.yml` |
| 10.3.1 / 10.3.2 updates and integrity | met | W | `.github/workflows/docker-publish.yml` (cosign, provenance, SBOM), `.github/scripts/release-guard.js`, `.github/scripts/npm-audit.sh` (red from `moderate`), app via Google Play and as an attested free version (`.github/workflows/android-foss-attestation.yml`) |
| 10.3.3 subdomain takeover | n/a | – | one self-hosted host, no subdomains of the project |

## V11 Business logic

| Req. | Status | Kind | Evidence |
|---|---|---|---|
| 11.1.2 / 11.1.4 limits against abuse | met | T | `t/security/rate-limit-shared-db.test.js`, `t/shares/guest-budget-db.test.js` |
| 11.1.6 concurrency | met | T | `t/security/edit-precondition-db.test.js`, `t/security/idempotency-db.test.js` |

## V12 Files

| Req. | Status | Kind | Evidence |
|---|---|---|---|
| 12.1.1 size limits | met | T | `t/security/upload-limits-db.test.js`, `t/security/form-limits-db.test.js`, `t/vouchers/voucher-pdf-bomb-db.test.js` |
| 12.2.1 file type from the content | met | T | `t/security/upload-limits-db.test.js` |
| 12.3.1 path manipulation | met | T | `t/security/upload-path.test.js` |
| 12.4.1 storage outside the web root | met | T | `t/security/media-auth.test.js` |
| 12.5.2 delivery without execution | met | T | `t/shares/guest-image-proxy-db.test.js`, `t/security/headers-every-response-db.test.js` |
| 12.6.1 SSRF via file addresses | met | T | `t/images/image-cache-source-db.test.js`, `t/images/image-proxy-cap.test.js` |

## V13 API

| Req. | Status | Kind | Evidence |
|---|---|---|---|
| 13.1.1 same encoding | met | W | `.github/workflows/web-ci.yml` (`npm run contract` and `git diff --exit-code`) |
| 13.1.3 no secrets in URLs | met | T | as 3.1.1 and 8.3.1 |
| 13.2.1 only allowed methods | met | T | `t/contract/input-contract-db.test.js`, `t/security/headers-every-response-db.test.js` (unknown route 404) |
| 13.2.2 schema validation | met | T | `t/contract/input-contract-db.test.js` |
| 13.2.3 CSRF with cookies | met | T | `t/security/origin.test.js` |
| 13.2.5 content type | met | T | `t/security/form-body-ignored-db.test.js` |
| 13.2.6 response headers | met | T | `t/security/headers-every-response-db.test.js` |
| 13.4.x GraphQL | n/a | – | no GraphQL interface |

## V14 Configuration

| Req. | Status | Kind | Evidence |
|---|---|---|---|
| 14.1.1 repeatable build | met | W | `.github/workflows/web-ci.yml` (`npm ci` from `package-lock.json`), `.github/workflows/docker-publish.yml` |
| 14.2.1 / 14.2.2 current dependencies | met | W | `.github/scripts/npm-audit.sh`, `.github/workflows/security.yml` (Trivy, OSV-Scanner), `.github/workflows/image-updates.yml` |
| 14.2.3 SRI | n/a | – | no content from third-party servers; everything from `public/vendor` |
| 14.3.2 no debug in production | met | T, W | `t/ops/start-bans.test.js`, `t/ops/protection-off.test.js`, `t/management/start-page-renderer-db.test.js`; `b/server-bans.grit` |
| 14.4.1–14.4.7 security headers | met | T | `t/security/headers-every-response-db.test.js`, `t/security/hsts.test.js`, `t/security/csp-violations-browser.test.js`, `t/security/csp-report.test.js` |
| 14.5.1 / 14.5.3 host and origin | met | T | `t/security/origin.test.js`, `t/security/security-server-limits-db.test.js` |

## What would remain to do

1. **2.1.7:** optional lookup in a leak database with k-anonymity (hash prefix), can be switched off
   for servers without internet.
2. **3.3.2:** lower the defaults to 30 min idle and 12 h maximum, or offer them as a profile.
3. **5.3.8:** Biome rule that forbids `child_process` outside `scripts/` and `jobs/`.
4. **6.3.1:** Biome rule against `Math.random` in the server code.
5. **6.4:** data key optionally from an external key service (e.g. Vault, cloud KMS).
6. **9.1.2/9.1.3:** test with a real Caddy that rejects TLS 1.1 and accepts 1.2/1.3.
7. **9.2.2:** TLS to PostgreSQL also in the Docker network.
