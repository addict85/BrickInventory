# Security of the web app

*English · [deutsche Zusammenfassung](SICHERHEIT.md)*

A short threat model for `Web-App/`. Paths are relative to `Web-App/`,
tests are under `Web-App/test/`. The reasoning is in the code and in
the commits, not here.

## Assets

| Asset | Where |
|---|---|
| Accounts, password hashes (argon2id, old ones still bcrypt), sessions, API tokens (hashed), passkeys (public keys) | PostgreSQL |
| TLS certificate and its key | at the operator's reverse proxy, never in the app |
| Collection, purchase prices, finances per account and household | PostgreSQL |
| Secrets: voucher PIN, TOTP, API keys, SMTP password | PostgreSQL, AES-256-GCM |
| Voucher PDFs (card number, PIN) | `data/vouchers/<account>/`, AES-256-GCM |
| Own instructions | `data/uploads/<account>/` |
| Shared image cache, shared instructions | `data/images/`, `data/instructions/` |
| Data key | `keys/data-key` (folder `DATA_KEY_DIR`, 0400, read-only for app and jobs), Docker secret `data_key` or `DATA_KEY` |
| Quota at Rebrickable, Brickset, BrickLink, Brick Owl | server keys |
| Shares: tokens, codes, guest sessions (SHA-256 only), invited addresses, access log | PostgreSQL |

## Attackers

1. **In the LAN** — reads and changes the traffic (also as a man in the
   middle), can set headers freely, may be in the same Docker network.
2. **From the internet** — behind the reverse proxy; guesses passwords, lures
   signed-in users onto foreign pages (CSRF).
3. **Another account** — signed in, tries to read other accounts' data or to change
   shared data (image cache, catalogue, instructions).
4. **Malicious upload** — PDF/image with the wrong type, decompression bomb,
   path parts in the name.
5. **Guest of a share** — without an account, with link and code; tries to see more than
   was shared or to change something. Likewise whoever finds a forwarded link.
6. **Code in the app process** — a vulnerability in a dependency or in the project's own code executes code
   in the container `app` or `jobs`. It has everything the process has, including the data key
   (see “Known residual risks”); it is limited by the database roles and the hardening of the
   containers.

**What row security achieves and what it does not.** The row rules follow the
account that the database itself has verified (migration 0150). In every transaction a request
presents its session ID or its token in plain text
(`prove_account()`, bound parameter, never in the log); the owner's function
checks it the way the app does (SHA-256 against `user_sessions` or
`api_tokens`, expiry, session version, active account) and stores the account in a
temporary table of the owner that is emptied at COMMIT.
`row_security_account()` only reads this table; `set_config('app.account', …)` no longer opens
anything. The runtime role `brickinventory_app` can neither
write the table nor create one of the same name beforehand (no `TEMPORARY`); a foreign
table of the same name counts as no proof anyway. Jobs act without a
secret: `assert_account()` may only be executed by the jobs role `brickinventory_jobs`,
which only the service `jobs` has. Before the COMMIT the
database layer checks that the verified account is still that of the calling frame
(`assert_context_unchanged()` via `CONTEXT_CHECK`, `db/transaction.ts`); a session that ends
in the middle of the request aborts it with 401. Cost: around 0.1–0.2 ms per transaction with an account
(measured in the commit of this change) — `account-proof-db`, `rls-context-guard-db`.

Injected SQL can therefore no longer choose another account: it would need the
plain text of a valid session or token, and the runtime role reads
neither sessions nor tokens (only hashes are stored anyway). What row security
still does not achieve: within the verified account and
its household the filters of the query decide (`scopeIds()`), and tables
without row security are protected by the role privileges: the runtime role reads neither
password hashes nor sessions (0115), no addresses and links in `users`
(0121), and writes neither passwords nor administrator rights (0117). In `users` it sees
only its own account and the household, in `account_links` only links
with its own account (0121) — `accounts-rows-protection-db`. Bound
parameters (no SQL from input strings) remain the first line of defence.

**Two system roles, none with `BYPASSRLS`.** Work across accounts runs in the service `jobs`
as `brickinventory_system_jobs` (jobs, re-keying, clean-up, due takeovers), in the
web process as `brickinventory_system_web`. The jobs system role has the table privileges of the old
system role, but opens other accounts' rows only via a named policy `system_jobs` per table in
`jobs_tables` (`postgres/app-role.sql`) and on the copies taken before migrations. The challenges of
sign-in (`webauthn_challenges`, `step_up_*`, `device_nonces`), `user_sessions` and every new
table stay closed to it: the service reads foreign CSV, PDF and image files, and a vulnerability there should
not reach every row. A jobs process whose system role lifts row security does not start in
production (`checkJobsSystemRole()`, exception `DB_ALLOW_JOBS_SYSTEM_BYPASS=1`) —
`system-role-jobs-db`. `brickinventory_system` (`BYPASSRLS`) is still created by `db-roles`, for
repairs with `psql`; no service knows its password. `web_tables` in `postgres/app-role.sql` gives the web system role **no table with
row security** (0221–0225; `app-role.sh` aborts if one is listed there) and no policy, only
- full row privileges on `global_settings` and `rate_limit_attempts`, `admin_log` and `app_logs` only read and
  append (0293: for the runtime role too, which only reads `schema_migrations`);
- full row privileges on tables without an account reference (catalogue, price and image stores,
  run state), which the runtime role also has;
- functions of the owner (`SECURITY DEFINER`, fixed `search_path`), per call one account,
  one name, one link, token or challenge hash, one token family or one job, and only the
  columns the caller needs:
  - **Accounts (0221)** `sys_account_*`: sign-in (hash for exactly one name, never a list),
    change of address and registration per link hash, password reset, session version; the first
    account only into an empty installation (`sys_account_create_first_admin`);
  - **Tokens and QR pairing (0222)** `sys_token_*`, `sys_qr_*`, the exchange as one whole function
    (`sys_token_swap`) under the row lock of the old token;
  - **Passkeys, challenges, device and request keys (0223)**;
  - **Household and account settings (0224)**: of another account only language and currency
    (`sys_account_setting`), a link only with the invitation that the sub-account has just
    redeemed (`sys_household_link`);
  - **Jobs and counters of the administration (0225)**: enqueue, schedule, count, list without payload
    and without account; from the stock only figures and numbers (`sys_held_*`);
  - from earlier `accounts_with_set()`, `delete_account_from_backups()`, `confirm_known_device()`
    (0151), the **sign-in functions of 0171** and the **guest functions of the shares of 0220**.

**Lists across accounts only for verified administrators.** The account list, administration log,
announced takeovers and the write paths of the administration (create account, role, lock,
delete another account, announce a takeover, cancel, retry, clear a job) check in the
database itself that the secret of the request (session ID or token, `requestSecret()`) belongs to an
active administrator (`admin_proven()`, the same lookup as `prove_account`). A role that
reads `users` anyway (jobs system role, system role, owner) does not need the proof:
due takeovers run in the service `jobs`. The jobs and system roles also receive the
`sys_*` functions, because they reach the same tables anyway; the runtime roles do
not — `system-role-web-db`.

What the web system role can no longer do this way: a query over all password hashes, token hashes,
reset and confirmation links or jobs with payload. What remains (honestly): the functions
take one account per call; whoever executes code in the web process can read names account by account
and fetch the sign-in password hash per name (argon2 runs in the app), create tokens account by
account (loudly: `sign_in_notices`, 0151) or set passwords. Clean-up work that affects all
rows of a table (expired tokens, due takeovers, sign-in notices) has
no function for the web process and runs only in the service `jobs`.

**Sessions and second factor only via functions (0171).** On
`user_sessions`, `second_factor` and `second_factor_codes` the
web system role no longer has a table privilege; `user_sessions` is reached by
`brickinventory_system` only this way too. The session store
(`src/account/session/functionStore.ts`, instead of connect-pg-simple) calls
`session_read/write/extend/remove/prune()` each with the SHA-256 of a session ID;
the sessions of an account (list, sign-out, upper limit, version change) go
through `account_sessions*()`, the second factor before sign-in through
`factor_active/secret/consume_step/consume_code/remove()` and
`factors_active()` (administration) — one hash or one account per call each.
A `SELECT * FROM user_sessions` or pulling all TOTP secrets with
one query is no longer possible from the web process. The account of a session
is a computed column `user_sessions.user_id` with an index (0170): the
queries per account no longer read every row. The start checks the shape of the roles:
a pure web process whose system role still reaches one of the three tables directly
does not start in production (`checkWebSignInTables()`, remedy:
run `app-role.sh` again, service `db-grants`) — `system-role-web-db`.

**The web system role no longer has `BYPASSRLS` (0183) and no policy (0221–0225).**
`app-role.sh` sets it `NOBYPASSRLS`, removes every policy `system_web` and refuses a table
with row security in `web_tables`. A table privilege granted later by hand therefore opens no
rows. The share log (`share_access_log`) is reached only via `share_log_access()`. The
start checks that the system role of a web process carries the functions (`systemFrameActs()`) and
reaches no table with row security directly (`checkWebSignInTables()`, otherwise “still reaches …
directly”, remedy `db-grants`) — `system-role-web-db`.

**Whatever goes across accounts is on a list.** Every call of
`asSystem()`, `inSystemContext()` and `inSystemFrame()` is listed with a reason per
file in `Web-App/scripts/checks/system-frames.json`;
`scripts/checks/check-system-frames.js` (`npm run lint`) lets no new one
through and requires that a dropped one leaves the list. In the web process a
system frame now only leads to the web system role and thus to the functions of the owner; in the service
`jobs` to the jobs system role with its policies `system_jobs`.

**`FORCE ROW LEVEL SECURITY` (0172).** All tables with policies enforce
row security for their owner too. The migration role (owner of the
database) keeps its way through an explicit policy `database_owner …
TO pg_database_owner`: migrations and the `SECURITY DEFINER` functions of the
owner work across all accounts, and `FORCE` could lift it anyway.
A role that owns tables without owning the database
(restore under a foreign name, old installation with the runtime role as
owner) is subject to the policies; the exception is visible in
`pg_policies` — `rls-coverage-db`.

Vouchers, purchase prices, collection, trash, wanted list, price alerts,
part summaries, imports, idempotency and the copies taken before migrations are
out of its reach, accounts and access only per call via a function. If a filter is missing in a
system frame of a request, the error stays limited to the tables without accounts. `test/db/system-role-web-db.test.js` pins
the list; all tests via `testServer` run with this role.

**Code execution in the process.** Whoever executes code in the web process (injected
dependency, RCE) has the runtime and web system roles, not the jobs role. With
the runtime role they reach only accounts whose session ID or token they have in
plain text — the requests that pass through the process during the intrusion.
Silently reading one account after another via `app.account` is no longer possible; the web system role
reads token hashes only one at a time for a known hash (0222), session rows likewise (0171).

The web system role writes sessions (via `session_write()` and `session_update()`) and tokens (via
`sys_token_create()`/`sys_token_swap()`: sign-in, QR pairing) and reads the session version. Whoever executes code in the web process
can thus create a session row or a token for any
active account and prove it. **This no longer happens silently**
(migration 0151): triggers of the owner write a notice into `sign_in_notices` for every row that an
account receives (INSERT, upsert, changed `userId` or `sid`, new or
rewritten token); the service `jobs`
sends it after about two minutes as the mail “New sign-in” with “That was not
me – lock account”, at most one per account and hour
(`src/account/login/signInNotices.ts`). The runtime and web system roles can neither change nor
delete the notices, and cannot write `known_devices`. Only the database itself
can drop a notice:
- `confirm_known_device()` with the secret of the device cookie `__Host-device`
  (256 bits, httpOnly, 400 days, encrypted in the cookie with the data key;
  an older plain-text cookie is still accepted and gets encrypted at the next sign-in),
  whose SHA-256 is already known for this account. An unknown device is only entered together with an open notice
  — no device can be made known silently through an older session.
- the first device of an account that has never had a session, a token, a
  notice or a device; accounts from before 0151 carry a marker for this.
- a token renewal where at COMMIT the living predecessor of the same
  account and the same family points to the new token, is shortened to the overlap
  and has no other successor (deferred
  constraint trigger). A replaced predecessor cannot be revived afterwards
  (`sign_in_token_guard`).
— `sign-in-notices-db`.

What remains, honestly:
- **Currently active sessions and devices:** requests that pass through the process
  during the intrusion show it session ID, token and device cookie. With them
  it reads this account without a new row, and with the device secret it creates
  a session that counts as a known device.
- **Redirecting or switching off mail:** the web system role writes
  `global_settings` (SMTP server, user, sender) and via the address functions `users.email`. Whoever
  switches off sending leaves the notices unsent; `jobs` then enters them into the
  administration log (`new_device_unmailed`), which is append-only. Whoever switches the
  SMTP server or the account's address to themselves reads the mail
  themselves; both remain visible as a change but are not reported here, since this code
  writes past the settings page. A change there is reported (see the administrator steps).
- **Forged renewal:** it stays without a mail, but ends the token of the
  real device after five minutes; the app signs out or reports the
  reuse (`token_reused`) as soon as the attacker uses the new token.
- **An account without any sign-in** (newly created, never signed in): the
  first session on it counts as the first device. The real first device then reports
  a new sign-in.
- **Passwords and administrator rights** are still set by the web system role; that is
  loud (mails to the account, administration log) but possible. It could only be closed completely
  if the database checked the sign-in itself (argon2 runs
  in the app, not in PostgreSQL).

With `ROLE=both` the one process has the jobs role; injected code may
name any account there via `assert_account()`, and the gain against code execution
is lost. Therefore the start in production refuses a process with `ROLE=both`
or without `ROLE` (`[start] ROLE=both … start refused`); the image sets no role,
`compose.yaml` sets `ROLE: web` and `ROLE: jobs`. Whoever deliberately runs one process
confirms it with `ROLE_COMBINED_CONFIRMED=1` and gives up this
layer; `npm run dev` is exempt. Whoever
executes code in the service `jobs` has the jobs and the full system role. Only
the supply chain, container hardening (without root, read-only) and the separate
migration role, which belongs to no process of the app, help against that. The administration log is
append-only for both system roles: a trace cannot be erased
afterwards. The plain text of the proof goes to PostgreSQL as a parameter; with
`log_statement` or `log_min_duration_statement` it would end up in the
database log. `compose.yaml` therefore starts PostgreSQL with `log_parameter_max_length=0` and
`log_parameter_max_length_on_error=0` — `compose-hardening`; whoever runs the database themselves
sets both the same way.

5. **Supply chain** — npm packages, actions, container images, foreign
   responses from Rebrickable, Brickset, LEGO.

## Protective measures

### Transport (1)
- HTTPS in front of everything: the app publishes no port, so only the operator's reverse proxy at its fixed
  address (`PROXY_IP`) reaches it. Certificate, TLS versions and the redirect of port 80 are in the operator's hands
  (`Web-App/README.md`, “Reverse proxy”); this project neither ships nor checks them: `compose.yaml` —
  `compose-hardening`.
- Every open POST path (sign-in with password, passkey or QR, registration, reset, share codes) goes
  through one limit of 120 requests per minute and client address, before a body is read or a hash computed:
  `openPostLimit` in `src/http/addressLimit.ts` — `public-entrance-db`. Without a sign-in a body may have 16 KB. The
  number of concurrent password checks is limited by the server's gate
  (`src/account/credentials/hashLimit.ts`, priority for known sign-ins, otherwise 503), the finer
  rates per address and account come after it — `hash-limit-db`.
- Passwords as argon2id (64 MiB, 3 passes, parallelism 1 — the low-memory choice from
  RFC 9106, above the OWASP minimum of 19 MiB: `src/account/credentials/passwordHash.ts`); an
  old bcrypt hash is valid until the next sign-in replaces it — `password-argon2-db`. bcrypt computes in
  at most 4 worker threads for this (fewer with a smaller cgroup quota, more
  with `BCRYPT_WORKERS`); idle ones end after 60 s — `bcrypt-pool`.
  As long as a bcrypt hash is still in the table, every check computes
  argon2 once and bcrypt once (at the highest old cost factor, against the
  real hash and a placeholder of the other kind): otherwise the
  response time would reveal dormant accounts with an old hash — `login-time-equal-db`.
- Slow clients do not hold the app: headers must arrive within 15 s, the whole request within 5 min (uploads), every body within
  10 s until the sign-in is known, on unknown paths and for CSP reports too (otherwise 408 `request_too_slow`):
  `src/infra/httpDeadlines.ts`, `src/http/bodyDeadline.ts` — `security-server-limits-db`.
- With a certificate authority of the operator's own the app pins the SPKI fingerprint of its root from the QR code
  (`fp`); the server reads it from `CA_CERTIFICATE`: `src/infra/tlsRoot.ts`, `routes/auth.ts` — `tls-root-db`.
- In addition, the QR code (optionally) carries `leaf`, the SPKI fingerprint of the
  certificate the server shows: asked at `TLS_PROOF_ADDRESS` or the trusted proxy, because many routers do not lead
  the public name back inside, otherwise under that name (`shownLeaf()` in `src/infra/ownLeaf.ts`). The page of the app
  shows the same key under a public CA to read and compare. The server
  includes it only if the chain holds against the public roots or the
  internal CA; otherwise the field is missing. The app
  compares it at the first contact and aborts on a mismatch
  (`CODE_MISMATCH`, cannot be confirmed); if the field is missing (older servers), the
  usual chain check applies: `src/infra/tlsLeaf.ts`, `ServerTrust.kt` — `tls-leaf`,
  `tls-root-db`, `CertificatePinTest`.
- <a id="server-proof"></a>**The server proves itself** to a signed-in app that has lost its pin or meets a new
  server key, so that no one has to scan or type (`POST /auth/server-proof`,
  `src/account/deviceAuth/serverProof.ts`, migration 0282; app: `ServerProof.kt`, `PinTrust.kt`,
  `ServerProofClient.kt`; shared cases: `shared/server-proof.json`) — `server-proof-db`,
  `tls-proof-address`, `ServerProofTest`, `ServerConfirmationTest`, `ServerProofClientTest`:
  - Both sides know K, the SHA-256 of the app token (`api_tokens.token`). The app sends only a hash of K under a
    label of its own (it names the row) and 32 random bytes. No token, no K, no header of the sign-in, and nothing
    else over this connection.
  - The answer is the server's leaf fingerprint and an HMAC-SHA256 under K over
    `brickinventory-server-proof:v1`, nonce, host, port and that fingerprint. Host, port and fingerprint are the
    server's own (`APP_BASE_URL`, its certificate) and never come from the request; an app that uses another
    address does not accept the proof.
  - The server looks up its certificate at the machine that ends TLS (`TLS_PROOF_ADDRESS`), never under the public
    name: whoever controls that name's DNS holds a valid certificate and would answer there too, and the server would
    vouch for them. Without a value it asks the one address of `TRUST_PROXY` on port 443 (`provenLeaf()` in
    `src/infra/ownLeaf.ts`): the server already believes this machine about every client. Such a guess may have a tunnel
    or CDN in front, whose key the app sees instead, and a proof for ours would block the app for good. So the public
    name has a veto there, never a vote: if it shows another key, there is no proof. Whoever controls DNS can thus only
    take the proof away, which leaves the question on the device. Without a known address there is no proof either
    (503); the setup check names that, and the log the first refusal.
  - The database computes the HMAC (`sys_token_server_proof`) over this fixed layout only, so K still never reaches
    the web process. An unknown, expired, revoked or locked access is answered the same way under a key nobody
    knows; content and work are the same. Asking changes nothing: it does not end the overlap of a swapped token.
    120 questions per hour and address, and the common limit of the open paths.
  - The app checks the HMAC in constant time and compares the fingerprint with the leaf of the handshake that asked.
    Equal: root and leaf are remembered as after a scanned code. A valid proof for another key: the connection is
    refused and cannot be confirmed (`PROOF_MISMATCH`). Everything else (older server, no answer, no valid proof):
    the dialog as before. Only under a publicly valid chain; an unknown or user CA keeps the dialog, and the first
    sign-in keeps the QR code.
  - A **passkey** is deliberately no confirmation: it proves the user to the server, not the server to the user, and
    a machine in between can pass the assertion on.
- `TRUST_PROXY` names exactly the reverse proxy; behind it the cookie with `Secure` and HSTS:
  `src/infra/config.ts` (`cookieSecure`), `startup/app.ts` — `tls-root-db`, `hsts`.
- No key of a certificate reaches the app: it knows at most the root certificate (`CA_CERTIFICATE`).

### Sign-in and session (2, 3)
- “Password ≠ user name” also applies when changing it with an app token and when
  the administrator sets it (name from the table) — `password-rule-db`.
- **Step-up confirmation for the account steps and for every lasting
  access** (owner's decision):
  - Account steps: change email (`PUT /auth/profile` with a new address), change password
    (`POST /auth/change-password`), set up or switch off the second factor or create new
    recovery codes (`/auth/second-factor/setup|disable|codes`) and delete the account
    (`DELETE /auth/account`).
  - Lasting access that would survive a captured session: create a lasting app token
    (`POST /auth/token-create`), create QR access (`POST /auth/qr-token`), create and delete a
    passkey (`POST /auth/passkey/register/options`, `DELETE /auth/passkeys/:id`,
    always, also without TOTP), join a household
    (`POST /settings/household/redeem`; there the code field is called `factor_code`, because `code`
    is the invitation code) and create or extend a view-only share
    (`POST /api/v2/shares`, `POST /api/v2/shares/:id/extend`: link and code keep reading until expiry,
    even after the captured session has been locked).
  - The same for session **and** app token.
  - Proof: with an active second factor only that factor — TOTP code, recovery code
    or passkey with user verification (UV); the password alone is then not enough. Without a
    second factor the current password. Every step needs its own proof (one
    exception below); there is no time window: a TOTP step, a recovery code and a
    passkey challenge are each valid once.
  - One mechanism: the route carries `stepUp` in the contract (`stepUpProof()` in
    `src/contract/base.ts`, OpenAPI `x-step-up`), checks with `requireStepUp()`
    (`src/account/http/stepUp.ts`, rule `checkStepUp()` in
    `src/account/credentials/passwordConfirmation.ts`) or decides explicitly
    `stepUpNotNeeded()`. If a route marked this way answers with success without having decided,
    `contractRouter` turns it into 500. Idempotency never repeats such responses.
    Without proof 400 `current_password_required` or `second_factor_required` with
    `step_up` (`password`/`second_factor`) and `passkey`; a wrong one counts towards the
    confirmation brake per access and account (`passwort`/`faktor`), and the owner learns about it
    by mail. The web interface asks in the dialog `stepup-modal`
    (`withStepUp()` in `js/generic/confirm-prompt.js`), the app before the call.
  - Revealing vouchers (number and PIN, PDF, export of all PDFs: `POST /vouchers/:id/plaintext`,
    `/vouchers/:id/pdf-grant`, `/vouchers/export/pdf-grant`; owner's decision of 8 Dec 2026):
    one proof, then a **release window** for this access, 5 minutes without a voucher step,
    at most 30 minutes (`src/account/http/revealApproval.ts`). In the browser the window lives in
    the server-side session and ends with sign-out; an app access with a device key
    opens it with the signed release (fingerprint or screen lock), one without a key
    with the same proof as in the browser. Here a passkey with user verification counts as proof even
    without a second factor: it proves presence at the registered device and creates no
    access. The first reveal per access and month sends the owner a mail with “Lock account”
    (`voucher_revealed`). Deleting a voucher stays without proof (can be undone) —
    `voucher-release-db`, `step-protection-db`, in the app `VoucherPlaintextTest`.
  - Final deletion (`DELETE /inventory`: everything into the trash, `DELETE /trash`: empty the
    trash, `DELETE /trash/:id`: one entry, in a parent account including sub-accounts) can only be
    recovered from a backup: session and app access require the proof, and the question is the
    only dialog. There is no transition period any more; `APP_DELETION_STEP_UP_FROM=off` refuses
    the start. The only exception: published apps below `X-App-Api` 4 (`TRASH_DELETE_STEP_UP_FROM`)
    send no proof for a single entry and delete it until 2027-02-01 with the sign-in alone
    (`sunset` of the entry `trash-delete-without-step-up` in `compat.json`; the exception ends by
    itself, without a switch) — `mass-deletion-step-up-db`, `protection-off`.
  - Administrator steps (`POST /auth/users`, `PUT /auth/users/:id/{admin,active,approve,password}`,
    `DELETE /auth/users/:id`, `DELETE /auth/users/:id/second-factor` and global values in
    `POST /settings`) require a fresh proof (field `admin_password`, otherwise as above), so that
    a captured administrator cookie alone grants no rights. Afterwards an **administrator window** stays
    open in the server-side session, 5 minutes without an administrator step, at most 15 minutes
    (`requireAdminStepUp()` in `src/account/http/stepUp.ts`); every fresh proof of an
    administrator session opens it. App tokens have no window: they need the device's step release
    **and** a proof. Own values in `POST /settings` stay without proof. Deliberately without proof
    are the operating switches (cache, background work, probes, design, finishing the initial setup,
    SMTP test) and the import of the configuration, which never takes over sensitive values (mail server,
    registration, API keys) anyway — `admin-step-up-db`, `step-protection-db`. A changed mail server,
    registration or API key is mailed to all administrators, a new mail server through the previous one
    (if that one no longer sends, only the administration log shows it) — `smtp-change-notice-db`.
  - All other steps (own settings, revoking a token, “end other sessions”) ask
    for nothing further; older apps may send the
    fields there, and the server ignores them (`legacyConfirmation()`) — `login-is-enough-db`.
  - Whoever has lost the second factor: the administrator removes it
    (`DELETE /auth/users/:id/second-factor`, after 24 hours with a mail and a cancel link,
    entry `second_factor_removed` in the administration log); afterwards the
    password counts as proof again — `step-up-db`, `admin-takeover-db`.
  - The only exception, the forced initial setup (owner's decision):
    the sign-in with the start password counts as proof for the forced
    password change, and this change as proof for the forced setup of the second
    factor (administrator without a factor); likewise a fresh sign-in of an administrator without a
    factor for setting it up. Only in the browser session (no app token), only for
    exactly this one step, once and for at most five minutes
    (`src/account/http/onboardingProof.ts`, `requireStepUp(…, schritt)`). A proof sent along
    is checked as always; an ordinary session still needs it —
    `onboarding-step-up-db`.
  - Tests: `step-up-db` (every marked route rejected without proof, rejected with a wrong one,
    accepted with proof, session and token), `household-join-db`,
    `passkeys-db`, `step-up-ui`, `step-up-lasting-access-browser` (household and QR in a
    real browser), `second-factor-sensitive-db`, `share-lasting-access-db` and `shares-owner-ui`
    (shares); in the app `SettingsViewModelTest` (joining a household via `StepUpGate`) and
    `SharesPageTest` (inviting to and extending a share via `StepUpGate`). The app itself creates neither
    app tokens nor QR access; these steps exist only in the web interface.
  The mail to the old address carries “That was not me”: a one-time link
  that reverts the change of address and ends all access — `email-not-me-db`.
  The notice mails after a password change, a switched-off second factor, a new lasting
  app access (settings), a new passkey, a new QR pairing, joining a household, a new or
  extended share (`share_created`, `share_extended`) and a new device carry
  “That was not me – lock account”: a signed link (7<!-- = LOCK_DAYS --> days, valid
  once; its use stays recorded for 8<!-- = USED_LINK_DAYS --> days, longer than the link
  lives; `src/account/accountLock.ts`, `deleteOldCounters()`) that ends all sessions, tokens and passkeys, revokes all
  shares (guest sessions and open codes go with them), forgets the known
  devices (0151), dissolves, like
  “Forgot password”, the link with parent accounts and open household invitations,
  discards an open change of address and replaces the password with an unknown one;
  the mail `account_locked` names what was removed, including the number of revoked active shares. An app sign-in (password, passkey, QR)
  is now reported as a new device only by the database (0151); the former immediate mail
  `token_added` of the web process was dropped there, as it only repeated the notice and could
  be suppressed by the process itself (owner's decision of 8 Dec 2026). The way back is only via “Forgot password”,
  entry `account_locked` in the administration log — `account-lock-db`,
  `account-lock-more-notices-db`, `sign-in-notices-db`, `mail-link-lock-ui`. A signature that does not consist of
  64 hex characters is “Link invalid” (`sameSignature` in `src/infra/secret.ts`).
- The code when setting up the second factor has a brake per account
  **and** access (session, hashed, or token family via `created_at`, which
  the exchange inherits): `src/account/credentials/passwordConfirmation.ts`,
  `src/account/credentials/loginLimiter.ts` — `second-factor-db`.
- No password oracle for locked and unconfirmed accounts: with the
  correct password they get the same answer as with a wrong one (without a code
  `second_factor_required`, with a code `credentials_or_code_invalid`; counted as a failed attempt). A new confirmation link is given by
  `POST /auth/bestaetigung-erneut` with the same answer and duration for every
  address — `account-deactivate-db`.
- No password oracle with a second factor (owner's decision): without a code an account with an active second
  factor always answers 401 `second_factor_required`, whether the password is right or not; an
  unknown name answers the same way. The hash runs in every case (same duration), and
  the attempt counts as a failed attempt in every case (same lock). Only with a code does
  the server check both: if the password **or** the code is wrong, the answer is
  `credentials_or_code_invalid`; a wrong password does not consume the code. The
  lock after 20 wrong codes in 24 hours (afterwards only a recovery code
  or passkey) does not show as an answer of its own either, only by mail to the owner. The
  passkey offer (`passkey`) depends on the server, not on the account
  (`src/account/login/loginCheck.ts`) — `login-password-oracle-db`, `second-factor-db`,
  `second-factor-daily-limit-db`. A wrong password on an account **without** a
  second factor also answers `second_factor_required` without a code (`checkPassword()`): such an
  account thus cannot be told apart from an unknown name or an account
  with a factor. The web interface and the app show the code field after
  `second_factor_required` (on the web with the hint that name and
  password are only checked afterwards); a changed name hides it again.
- Lock per address and per account with a growing wait time:
  `src/account/credentials/loginLimiter.ts` — `login-lock-db`, `ip-throttle-parallel-db`.
- “Known” is a browser that has already signed in with this account
  (device cookie `__Host-device`, 30 days), not an address: a stranger
  behind the same NAT or proxy thus does not inherit the owner's exemption from the
  account brake and the address lock. The app sends no device cookie
  and never counts as known — `login-lock-db`, `login-spraying-db`,
  `login-known-device-db`.
- Daily limit: after 50 failed attempts in 24 hours the password is only valid
  with a second factor. Unknown devices count together, every known
  device on its own; a stranger thus cannot lock the owner out of their devices. “Forgot password” clears
  all counters. Without a second factor the owner receives, for a locked new
  location, a signed one-time link that lets this address count like
  a known one for one day (one mail per hour per address, ten per day):
  `src/account/credentials/loginLimiter.ts` — `login-daily-limit-db`.
- Session: `httpOnly`, `sameSite=strict`, `secure` behind TLS (otherwise `auto`: Secure
  as soon as the request came via https — `session-cookie-db`), idle and
  maximum lifetime, new session ID at sign-in: `src/account/session/sessionDeadline.ts`,
  `src/account/accesses/accessEnd.ts` — `session-idle-db`, `session-max-duration`, `session-app-db`, `auth-sessions-db`.
- A password change and account deletion end sessions and tokens —
  `auth-sessions-db`, `token-runtime-db`. Every ending of all access (`endAccesses()` in
  `src/account/accounts/accounts.ts`: password change, “Forgot password”, lock link, “That was not me”
  on a change of address, deactivation, due takeover by the administrator) also revokes all
  shares of the account, in the same transaction (the function is passed in by `startup/wiring.ts` from
  `src/shares`) — `share-lasting-access-db`.
- Ended sessions stay ended: every session carries
  `users.sitzungs_version` from the sign-in; whoever ends access (password,
  lock, role, deletion, “end other sessions”, 2FA switched on) increments it, and
  every request compares (5 s cache per account, which an increment empties immediately in every
  web process via NOTIFY; without a listening connection there is none). A row written back by a
  running request is therefore no longer valid:
  `src/account/session/sessionVersion.ts` — `session-version-db`, `session-version-processes-db`.
- Throttles per address count an IPv6 /64 as one address, IPv4 in IPv6 as
  IPv4: `throttleAddress()` in `src/infra/throttleAddress.ts` — `throttle-ipv6-db`.
- App sign-in: token with a fixed maximum lifetime from sign-in, which the exchange inherits:
  `TOKEN_MAX_DAYS`, default 90<!-- = TOKEN_MAX_DAYS --> days. Every access ends this way; a
  request of the app for more is cut to this limit, old tokens without an end are capped by the
  clean-up run (`boundUnlimited()`) — `token-scope-rotation-db`.
- Tokens with a scope: `app` never has administrator rights, QR codes only give `app`;
  administrator routes require a session or the scope `voll` (full). Sliding expiry
  (`TOKEN_IDLE_DAYS`, default 90<!-- = TOKEN_IDLE_DAYS --> days), exchange via
  `/auth/rotate-token` with a 5 min overlap; the former choice “unlimited” no longer exists,
  older pages still send it and receive the maximum lifetime;
  device list with scope, network and expiry: `src/account/deviceAuth/deviceToken.ts` —
  `token-scope-rotation-db`, `token-grace-period-db`.
- The scope `voll` is only minted at sign-in with a second factor (code or passkey) or
  via the passkey sign-in; a password alone gives `app`, even if `voll`
  was requested. Administrator routes additionally require, with the token, the
  step release of the device key — `full-scope-token-db`.
- Passkeys (WebAuthn) without a password and as a second factor; challenge valid only
  once, counter, origin from `APP_BASE_URL` or from an accepted app certificate
  (the published app, `PASSKEY_ANDROID_CERTIFICATES`) — at sign-in as well as at
  registration; the app creates passkeys via the Credential Manager, with the same step-up as
  the browser: `src/factors/passkeys.ts` — `passkeys-db`. TOTP: `src/factors/secondFactor.ts` — `second-factor-db`.
- “Passkey only” per account (`users.passkey_only`, migration 0164, Account → Passkeys): as long as the
  account has a passkey, neither password nor TOTP code opens it, and only the passkey counts as
  step-up proof. The sign-in answers like an account with an active factor
  (`second_factor_required`), revealing neither the choice nor the password. Switching requires
  the step-up in both directions, switching on a passkey; every change sends a mail,
  switching off with “Lock account”. Without a passkey (last one removed, “Lock account”) the
  password applies again — `passkey-only-db`.
- `REQUIRE_SECOND_FACTOR=all` (default; `admins` only in tests): every account without TOTP and without an effective
  “Passkey only” receives after sign-in only the setup of the code generator (403
  `second_factor_mandatory` for everything else, as for administrators): `openFactorRequired()` in
  `src/account/accounts/accounts.ts` — `admin-second-factor-db`.
- Step protection of the app: the server accepts the device key only with Android
  Key Attestation (`src/devices/attestation/`): chain up to Google's root,
  no link on Google's revocation list, key in the TEE or StrongBox with
  device lock on every use, locked bootloader and verified
  boot (RootOfTrust `deviceLocked`, `verifiedBootState = Verified`), optionally
  a minimum patch level (`ATTESTATION_PATCH_MINIMUM`). The list is loaded by the
  job process every six hours (job `widerrufsliste`); if it is missing or
  older than `ATTESTATION_REVOCATION_DAYS` (7), the server accepts no new
  key, instead of accepting unchecked (UPGRADE.md up to 83d65e5d, §60) —
  `devices-attestation`, `step-protection-db`, `attestation-revocation-list-db`.
  If an app access has no device key, the step protection lets the
  voucher steps through to the route; there, revealing requires a step-up proof
  (password, code or passkey) and thereby opens the same window as the signed
  release (`openProvenApproval`), deleting works without. A stolen app token without a
  key therefore no longer reads a PIN (until 8 Dec 2026 the app's screen lock was
  enough). An access with a key still needs the release; administration and the second
  factor stay closed without a key (`device_key_missing`) — `step-protection-db`.
- **Device-bound app tokens (request signing, following RFC 9449/DPoP)**: a token alone should
  no longer be enough if it was copied from the device (device backup, malware, the log
  of a proxy).
  - Key: after every sign-in (password, passkey, QR) the app creates its own
    request key in the keystore, EC P-256, not exportable, in the TEE and without
    user authentication or an unlock condition: outbox, widget and price alert also sign
    while the device is locked. The step key (device lock on every use) stays for the
    steps. TEE instead of StrongBox, because every request is signed: StrongBox needs a multiple
    per signature and serves only a few operations at a time (image grid).
  - It is bound **in the sign-in itself**: the app fetches `POST /api/v2/auth/bind-nonce`
    (stateless: time, random and HMAC with the data key, valid for ten minutes), creates the
    key with this nonce as the attestation challenge and sends the chain as
    `request_key.chain` with `POST /auth/login` or `/auth/passkey/login`. The server checks the
    attestation (chain up to the root, revocation list, locked bootloader, our package, without
    requiring a device lock) and binds the key to the new family before the token leaves the
    response (`request_key_bound`). There is therefore no window in which a copied token could deposit its own
    key. If the chain does not hold, the sign-in still succeeds,
    and the app deposits separately like older versions: nonce of the family,
    `POST /api/v2/device/key` with `purpose: "request"`, only in the first ten minutes of the family.
    A second, different key does not replace the first (`device_key_exists`); table
    `request_keys` (0155), one row per family.
  - Proof: header `X-Request-Proof: v=2;ts=…;nonce=…;body=…;sig=…`. Signed (SHA256withECDSA)
    are the lines `BrickInventory-Request/2`, method, path with query as in the
    request line, time, nonce, SHA-256 of the sent bytes of the body (also multipart, empty for
    none), SHA-256 of the token and the header `Content-Type` (trimmed, lower case,
    empty without): otherwise the same bytes could be delivered under another type. Without `v`
    version 1 applies, without the last line, as apps send it under `X-App-Api: 3`; from an app with
    API level 3 (it always signed version 2), and once `API_MIN_APP` reaches 3 from nobody any
    more (`compat: request-proof-v1`). Version 3 adds the origin of the server as the last line (`proofOrigin()`: scheme,
    host and port of `APP_BASE_URL`, never the `Host` of the request, which a proxy may change): a proof made for
    one address does not hold at another. The server names this origin in `token_info.request_proof_origin` of
    `GET /auth/me`; an app signs version 3 only while that equals the address it uses, otherwise (LAN address, no
    `APP_BASE_URL`, older server) version 2. Both stay accepted, see the residual risk in ADR 0011.
    A refused version 3 is repeated once as version 2, and the app stays there until the server names its origin again
    (`ProofOrigin`, only in memory); for a guest share the server names it to a
    bound app session in `GET /share/info` (`request_proof_origin`) and accepts version 3, published apps sign
    version 2 there. The time may deviate ±120 s from the server's clock (the
    app adjusts via the header `Date`); the nonce is valid once per family
    (`request_proof_nonces`; expired ones are dropped at the family's next proof and hourly,
    so the stock stays limited to one time window per family). The server hashes the body
    on arrival, before any parser reads it (`src/http/bodyDigest.ts`); if it does not match, the
    request ends before the route at the latest. Comparisons in constant time; proofs and tokens appear in
    no log.
  - Rule (sticky): if the family has a request key, **every** request with a
    bearer token needs the valid proof — API, `/auth/me`, images, files and the exchange
    (`/auth/rotate-token`). Without proof 401 `request_proof_required`; with a wrong, old,
    repeated one or one for a different body 401 `request_proof_invalid`. There is no way back to “without”;
    the exchange inherits the family and thus the key. The only exception is
    `POST /auth/logout`: it only ends the access, and the app's sign-out job runs without
    the key.
  - Transition: families without a request key (app up to android-v2026.11.30, access from the
    time before the update, devices without key attestation, tokens created in the web app) keep working
    unsigned; a proof sent along is not checked there. The key cannot be added later
    (ten minutes after sign-in): whoever was allowed to deposit it later
    could also do so with a stolen token. The new app therefore binds at every sign-in;
    an old family ends at the latest with its fixed maximum lifetime (`TOKEN_MAX_DAYS`). From the
    day in `REQUEST_PROOF_REQUIRED_FROM` this no longer applies either. Without a value that is at once
    (`REQUEST_PROOF_DEFAULT_DAY`, a day already past), in every mode except `NODE_ENV=test`: apps bind since
    android-v2026.12.13.1, and a transition would leave copied tokens usable meanwhile. A token created in the browser
    (`token-create`) never binds and therefore ends already after `WEB_TOKEN_MAX_DAYS`
    (default 30 days). Afterwards
    an unbound access receives `401 request_proof_required` with the hint to update the app
    and pair it again. `off` switches this off; operation then starts only with
    `REQUEST_PROOF_REQUIRED_FROM` in `PROTECTION_OFF_CONFIRMED` (`startBans()`, `protection-off`). How many living accesses are still unbound and from
    when they end is shown by the administration under “Jobs”
    (`GET /api/v2/admin/request-binding`). With a day set: a family
    without a key whose ten-minute window has passed receives 401 `request_proof_required` at every request and at the
    exchange and must sign in again — also one created after the day
    that has not deposited its key. The device list shows per access “Device-bound”
    or “Not device-bound” (`request_bound`) — `request-proof-required-db`.
  - Refusal: `POST /device/key` answers a refused attestation with 400 `device_key_attestation` and
    `attestation: { reason, permanent }`, the sign-in with `request_key_refusal`
    (`src/devices/attestation/refusal.ts`). `permanent: true` (unlocked bootloader, foreign boot key, no
    attestation, software key, foreign app certificate, unknown root, revoked) means that no attempt on this
    device can succeed; expired intermediates, an old challenge and a missing revocation list are temporary.
    The exact reason stays in the server log.
  - **Devices that can never be attested** (`REQUEST_KEY_WITHOUT_ATTESTATION=1`, off by default, counts as a
    switched-off protective layer): on a permanent refusal the server binds the key of the chain's first
    certificate all the same, `request_keys.attested = false`. Without it such devices lose the app ten minutes
    after every sign-in once signatures are mandatory.
    *What still holds:* a token copied on its way or from a log opens nothing without the key; one family, one
    key, ten minutes; the step-up never accepts such a key (`device_keys` keeps demanding the full attestation),
    so vouchers, administration and factors ask for password, code or passkey.
    *What no longer holds, and for every account of the server:* the server cannot tell a device that cannot
    attest from a client that claims so. The key may lie in software, so malware with root on the device copies
    token and key together; someone with the password can bind a script instead of the app; and in the first ten
    minutes of a family that did not bind at sign-in, a thief of its token can bind a key of their own without a
    phone. *Visible:* the device list says “Without device proof” (`request_attested`), the administration counts
    such accesses (`unattested_families`). Switching it off again binds no new ones; existing ones end with
    `TOKEN_MAX_DAYS` or in the device list — `request-key-unattested-db`.
  - `request-proof-db`; in the app `RequestSigningTest`, `RequestKeyBindingTest`,
    `LogoutCleansEverythingTest`.
- Passwords are compared only by `passwordFits()` (`src/account/credentials/passwordHash.ts`):
  `bcrypt.compare` exists only in the pool, `@node-rs/argon2` only there —
  `login-is-enough-db`. The administrator's emergency exit
  (`DELETE /auth/users/:id/zweiter-faktor`) exists only for other accounts.
  A new email counts as confirmed only after the link, also for the administrator
  — `second-factor-sensitive-db`, `passkeys-db`, `household-join-db`.
- Notice mails on a new app token and QR access (owner), a new administrator
  and a second factor removed by the administrator (all administrators, the account
  itself): `src/account/accountNotice.ts` — `access-hint-db`.
- Mail “New sign-in” for every new device (browser without a known
  device cookie, every new app token except a renewal), enforced by the database
  and sent by the service `jobs`, with “Lock account”; see
  “Code execution in the process” — `sign-in-notices-db`.
- Recovery codes: 80 bits, as an HMAC with a subkey of the
  data key and bound to the account — `second-factor-db`. Codes from before
  1 Nov 2026 (50 bits, unsalted SHA-256) are no longer valid: the sign-in
  does not accept them, migration 0148 deleted them together with the column `old_valid_until`
  — `legacy-recovery-codes-migration-db`.
- Administrator against administrator: setting a password, removing the second factor,
  deactivating, withdrawing the role and deleting take effect only after 24 hours, with a mail to
  the target and all administrators. The target cancels by signing in (password,
  passkey, QR pickup) or via the one-time link in its mail; a
  due takeover is dropped if the target has been deactivated in the meantime:
  `src/account/admin/adminActions.ts` — `admin-takeover-db`.
- Deleting another account takes effect for **every** account only after 24 hours (not only for
  administrators): deletion is final, a captured administrator account thus destroys nothing immediately, and
  the owner can object by signing in or via the link. Whoever announced it withdraws their own
  announcement with `DELETE /auth/users/:id/announced` (operating error); announcements by other
  administrators stay. Only deactivating a non-administrator stays immediate (reversible) —
  `admin-takeover-db`.
- AES-GCM only with the full 16-byte tag: `src/infra/secret.ts` — `secret-tag-length`.
- A password reset revokes tokens, sessions and all passkeys and
  also undoes what an intruder might have created: the link with
  parent accounts above this account (the household upwards), open
  household invitations and a pending change of address; the notice mail
  names what was removed (`resetPassword()` in `src/account/accounts/accounts.ts`) —
  `password-forgotten-foreign-access-db`. The change revokes passkeys at the
  API's request (`passkeys_widerrufen`); the interface pre-ticks the box. Notice mail on a new passkey and on a
  password change/reset, with the accounts that see the collection —
  `passkeys-db`.
- “Forgot password”: one link per account and 15 minutes, the same answer
  and minimum duration for known and unknown addresses; links only from
  `APP_BASE_URL`, never from headers — `forgot-password-db`.
- Registration: a taken address, a taken name and a new account answer the same way and after
  the same minimum duration (1 s, `withMinDuration` in `src/account/registration/registrationFlow.ts`);
  the mail goes out afterwards without waiting, so that the mail server's latency does not
  reveal the case. `email_sent` therefore means “mail on its way” — `security-across-cut-db`.
- Start password of the first administrator in `keys/start-password/admin.txt` (0600), next to the
  data key and thus outside every backup of `data/`; only the service `migration`
  writes there, `app` and `jobs` see the folder only read-only — `start-password-file-db`.
- Start password (`must_change_password`): until the change only
  `change-password`, `logout` and `POST /device/key` (the
  app's device key, which the server accepts only right after sign-in),
  otherwise 403 `password_change_required`: `BEFORE_SWITCH` in
  `src/account/http/entry.ts` — `password-required-switch-db`, `step-protection-db`.
- User names unique regardless of upper/lower case
  (index, migration 0090) — `account-create-db`.
- “Delete all my data” deletes only one's own account, after a confirmation question
  without a password — `everything-delete-household-db`.
- Mail addresses appear in the log only masked — `household-join-db`.
- In production no start with the example `SESSION_SECRET` or
  example database password: `server.ts`, `src/infra/configChecks.ts` (`startBans`) — `start-bans`.
- `/api/v2/startup-status` names the step and sub-step only when signed in — `public-entrance-db`.

### Origin of the client address (1)
- `TRUST_PROXY` trusts only explicitly named addresses or small
  networks; default loopback, `docker`/`true`/hop counts refuse the start. So does the gateway of the Docker network
  (found in the container's default route), unless `PROTECTION_OFF_CONFIRMED` names `TRUST_PROXY`: every client of a
  published port arrives from there and could state any address, past each lock per address:
  `src/infra/proxyTrust.ts` — `login-lock-db`, `proxy-hint`, `start-bans`.
- `compose.yaml`: fixed network `172.28.73.0/24`; a reverse proxy gets
  a fixed address in it, and exactly that one is in `TRUST_PROXY` — `compose-hardening`.

### CSRF (2)
- Changing requests: `Sec-Fetch-Site`, otherwise `Origin`/`Referer` against the host
  and `APP_BASE_URL`; a cookie session without an origin is rejected, bearer
  without a cookie is exempt: `src/http/origin.ts` — `origin`.
- The app answers only under the name from `APP_BASE_URL` (otherwise 421
  `foreign_host`), against DNS rebinding in plain-text operation; without
  `APP_BASE_URL` (only with `APP_BASE_URL_MISSING_OK=1`) under no name. Exempt
  are loopback, IP addresses, `/ca.crt` and the health paths:
  `onlyOwnHost` in `src/http/origin.ts` — `security-server-limits-db`, `origin`.
- Email confirmation only by button: `GET /verify` shows the page,
  `POST /auth/email-bestaetigen` confirms; a link scanner confirms nothing
  — `security-server-limits-db`.

### Access to other accounts' data (3)
- Every query via `scopeIds()`, every write for another account via `mayWriteFor()` (household):
  `src/household/household.ts` — `entry-foreign-delete-db`, `vouchers-db`, `pdf-jobs-db`.
- Uploads only for the owner and the parent account: `routes/dataFiles.ts` — `media-auth`, `files-inbound-lock-db`.
- Moving a purchase price: a foreign acquisition ID answers like a missing one
  (404 `purchase_price_not_found`), no oracle for taken IDs:
  `moveSource()` in `src/household/household.ts` — `security-server-limits-db`.
- Set, part and figure images (`/images/…`) are catalogue: every signed-in account and every
  guest receives them, likewise `image_local` in the catalogue, `/sets/info` and `/sets/barcode` (since 0105
  the catalogue search shows set images to everyone; `imageReleased()` in `src/images/imageScope.ts` only checks
  the path). Within scope stay instructions (`/data/instructions/…` only for sets in the household's
  stock, foreign and missing answer the same with 404: `instructionReleased()` —
  `idor-matrix-db`) and foreign capture rows (`rb_sets.source = 'api'`: placeholders or sets loaded for an
  account that the Rebrickable CSV does not know): `/sets/info`, catalogue list,
  year distribution and catalogue detail answer for them as for a number never recorded; only the
  household holding the set sees them (`setInfoForAccount()` in `src/sets/content.ts`,
  `catalogWhere()` in `src/catalog/repository/catalogSearch.ts`) — `catalog-capture-rows-db`.
- Parts import (`POST /sets/:setNumber/parts`) only for sets in scope, for
  their owner: `routes/api/sets.ts` — `parts-import-ownership-db`.
- The household currency is set only by the parent account (sub-account: 403
  `currency_main_account_only`) and only for its household downwards; if a
  sub-account also hangs on a foreign parent account with a different currency: 409
  `currency_shared_sub_account`: `src/settings/userSetting.ts` — `household-currency-db`.
- Vouchers never via the household, not even for administrators — `vouchers-db`.
- Database privileges by role (migration 0117, `postgres/app-role.sh`): the
  runtime role writes in `users` only first and last name and reads
  `global_settings` only; password, administrator right, address, links,
  session version and global settings are written only by the system role.
  `verwaltungsprotokoll` is append-only for both; it is cleaned up via a
  function of the owner with a fixed deadline. Vouchers and idempotency entries
  are seen only by the own account (0118) — `db-role-db`, `rows-protection-db`.

### Shared data (3)
- Image cache only from checked catalogue addresses, never from details supplied by the client
  (`imagesFromCatalog()`): `src/instructions/pdf/pdfGeneration.ts`, `src/catalogSync/imageFollowUp.ts` —
  `image-cache-source-db`.
- Set number for the image job only from a pure Rebrickable set address:
  `routes/imgProxy.ts` — `image-cache-source-db`.
- Only the administrator replaces shared instructions (delete and fetch again);
  whoever has the set only fetches missing ones, once per set and day:
  `routes/api/setsInstructions.ts` — `step-protection-db`.

### Uploads (4)
- Type from the content, extension from the MIME type, random name, quota per
  account: `routes/api/sets.ts`, `src/http/fileUpload.ts` — `upload-limits-db`.
- Quota per account and overall limit also with concurrent uploads: every row that owns a file
  carries its size (`instructions.file_bytes`, `vouchers.pdf_bytes`, migration 0252), in
  the same transaction as the row; the overall limit reads `upload_bytes_total()`. The file of an instruction
  whose set is in the trash stays and counts (`trash.files`, migration 0330) until the entry is purged;
  `upload_file_used()` then tells across accounts whether anyone still names it — `trash-complete-db`. `reserveUpload()`
  reads these sums, checks them together with open bookings and books the size without further waiting before
  writing; no folder is read, and uploads of different accounts do not wait for each other.
  A slot, a booking and an event stream end with the response, also when the client left while the server
  still asked the database (`src/http/releaseOnClose.ts`); a `Content-Length` larger than the route's largest
  form is refused before it is booked — `aborted-request-db`. Rows from before 0252 are measured afterwards by the hourly clean-up. Without `Content-Length` the route books its
  maximum size. Instructions check again after writing and delete on overrun, which
  also covers a second web instance; for voucher PDFs (at most 2 MB) a remainder of one file
  stays possible between two instances — `upload-reservation`, `instruction-upload-db`.
- At most 2 uploads, one voucher PDF and 6 event streams at the same time per account, across all
  web processes: every slot is an advisory lock on a separate connection per process
  (`src/http/accountLimit.ts`); a crashed process releases its slots with the connection —
  `upload-limit-db`, `account-slots-shared-db`. That connection gives up after five seconds without an answer; the
  request then ends with 503 `server_busy` instead of waiting, or blaming the account.
- What a foreign server makes this one receive is bounded too: a redirect or an unused answer ends its connection
  (`src/infra/fetch.ts`), and the archive of the ECB unpacks to at most 64 MiB, off the main thread
  (`src/finances/exchangeRates.ts`) — `fetch-helper`, `clients-background`.
- `/metrics` counts no failed attempts, so a `METRICS_TOKEN` of fewer than 24 characters refuses the start unless
  `PROTECTION_OFF_CONFIRMED` names it — `protection-off`.
- Importing the settings file takes a fresh proof (password or passkey) like every other step of an administrator that
  changes addresses and keys: a session left open could otherwise replace the mail server — `step-protection-db`.
- The API reads only JSON bodies (no `urlencoded` parser): a form of a foreign page that can be
  submitted without a CORS preflight arrives as an empty body (400) —
  `form-body-ignored-db`.
- Voucher PDF at most 2 MB, read and exported in a process of its own (`src/vouchers/pdfProcess.ts`: no
  secrets, memory and time limit; Node's permission model lets it read only `dist`, `assets` and `node_modules`, no network
  and no further process, so injected code cannot reach the data key the server's user may read), decompression limit in pdf-lib's decoder: `src/vouchers/pdfLimits.ts`.
  At most two jobs per account wait or run there, counted until the work ends and not until the client leaves: one
  account could otherwise fill the queue by cancelling — `voucher-pdf-bomb-db`.
- Voucher PDFs encrypted; deleting an account removes uploads and
  vouchers: `src/vouchers/voucherFiles.ts` — `account-files-db`.

### Outbound requests (SSRF, 5)
- The balance lookup at lego.com goes through `src/infra/fetch.ts`: only
  `www.lego.com`, also after a redirect; a POST follows none; responses
  at most 4 MB (page) or 512 KB (lookup), 20 s — `balance-lookup-paths`, `redirects`.
- One way out: `src/infra/fetch.ts` (`fetchHttps()`, `openHttps()`).
  Only https, host list for the start and every hop, relative `Location`
  resolved, at most 5 redirects, byte limit (announced and counted),
  overall deadline, `Authorization`/`Cookie` are dropped on a host change; every
  error becomes a rejection, no throw in the response callback. Error texts without the
  query part (API keys are there), foreign response text only shortened
  in the log — `fetch-helper` (real TLS server), `redirects` (nobody
  else calls `https.get`/`fetch`), `download-limits`, `img-proxy-size`.
  Hosts exact (subdomains only via a `*.` entry, only for `lego.com`), only the
  standard port, no userinfo: `hostAllowed()` in `src/infra/externalAddresses.ts` — `redirects`.
  The only exceptions are `scripts/ops/loadtest.js` and `scripts/checks/check-api-contract.js`,
  which call the own server from the command line.
- Image proxy: cache key without a timestamp in the query part, CDN fetches throttled per
  account (`IMAGE_FETCHES_PER_MINUTE`), cache capped
  (`IMAGE_CACHE_MAX_MB`), responses `Cache-Control: private`:
  `routes/imgProxy.ts`, `src/images/imgCacheServe.ts` — `image-proxy-cap`.
  Only an image type from a list goes out (JPEG, PNG, GIF, WebP, AVIF),
  never the raw header of the CDN; otherwise JPEG (`imageType()`) —
  `image-proxy-cap`. Every response of the proxy carries, like uploaded files,
  `Content-Security-Policy: sandbox; default-src 'none'` instead of the app CSP
  (`routes/imgProxy.ts`) — `guest-image-proxy-db`.
- Numbers as an encoded path segment (`pathSegment()`) — `foreign-paths-db`.
- The Brickset key goes as a form field of a POST, never in the address that proxies and
  access logs record: `clients/brickset.ts` — `clients-brickset`.

### Inputs (2, 3)
- Parts list of the PDF job by schema (`PdfInput`): at most 5000
  items, field lengths, quantity 1–9999; only known fields go into the job
  — `pdf-jobs-db`.
- Body and query in production against the API contract, right before the
  route (`checkInput()` in `src/http/contractRouter.ts`): a wrong type,
  too long a text or a repeated query parameter yield 400
  `input_invalid` — `input-contract-db`. Routes without `input` in the
  contract check themselves (`src/contract/input.ts`).
- First/last name without control characters and web addresses (`nameValid()`). Mails to
  unconfirmed addresses (confirmation, reset, “name taken”) greet
  without a name; the console only shows the link passed by the sender:
  `src/mail/transport.ts`, `src/mail/mailer.ts` — `mail-foreign-text-db`, `mail-link-console`.

### Output and headers (2)
- CSP without inline scripts, `X-Frame-Options`, `nosniff`, HSTS only with
  `req.secure` (i.e. behind the trusted proxy), not after a raw
  `X-Forwarded-Proto`: `securityHeaders()` in `startup/app.ts` — `hsts`, `csp-report`, `styles-csp-browser`, `frontend-escaping`.
  `includeSubDomains` only with `HSTS_INCLUDE_SUBDOMAINS=1` (default off): other names
  under the same domain often still speak http in a home network — `hsts`. Recommended for a
  public own domain: `HSTS_INCLUDE_SUBDOMAINS=1` and `HSTS_PRELOAD=1` (`preload`,
  then an entry on hstspreload.org); the start refuses `HSTS_PRELOAD` without the subdomains or with less than
  one year.
- Images: no decoder takes more than 40 MP. sharp with `limitInputPixels` (also for
  formats the header check does not know), Jimp only after the header check
  (`src/images/imageGuard.ts`, `src/images/thumbs.ts`) — `image-pixel-limit`.
- Streams and collective reports (capture stream, CSV/XML imports) report
  domain errors with a code, everything else as `internal_error`; the text is only
  in the log: `publicError()` in `src/infra/error.ts` — `route-error-responses`.
- 4xx without a code never name the text of a library (parser, file path,
  zlib), but `request_invalid`, `not_found` or
  `request_too_large`; own sentences carry the class `Meldung`:
  `handleRouteError` — `security-server-limits-db`.
- The action dispatcher is no script gadget: no `mouseenter`, per event only
  the handlers in use, no fallback to `window`; delete, account, tokens
  and administration only from elements of the markup at load time or from
  templates with `echt()` (random mark per page load):
  `public/js/generic/actions.js`, `public/js/core/registry.js` — `actions-protection`.
- No version to the outside: the page shell (`/`, sign-in page) names neither version nor build,
  `GET /api/v2/health` names `release` only to signed-in administrators (the page “More” fetches it
  there); anonymously only `status` remains. Whoever knows the version knows which known vulnerabilities they
  can try — `start-page-renderer-db`.

### Log and quotas
- Balance lookup at lego.com: first at most 20 per account and hour
  (429 `too_many_requests`), then one per 30 s across all
  accounts; the pause after the bot protection is only triggered by a lookup that has passed both
  limits: `src/vouchers/balanceThrottle.ts` —
  `voucher-remove-empty-db`.
- `X-Request-Id` only from `[A-Za-z0-9._:-]{1,64}`, otherwise an own identifier: `src/infra/log.ts` — `log`.
- Third-party quota: a quarter per non-administrator, half for all of them together;
  jobs count for the account that enqueued them:
  `src/externalSources/apiQuota.ts`, `src/jobQueue/jobs.ts`.
- Per target address (hashed, `name+tag@` counts as `name@`): registration 3/h (429),
  “Forgot password” 3/h (silently no mail): `src/account/credentials/targetThrottle.ts` —
  `mail-foreign-text-db`, `security-across-cut-db`.
- Registration with a taken user name: the answer equals that of a new
  account, the mail “Name taken” goes to the address given. This is the
  one response that tells a stranger something about other accounts, and it cannot
  be avoided entirely (whoever registers a free name also knows that
  it was free). Besides 5/h per sender and 3/h per target address, therefore at most
  10<!-- = NAME_TAKEN_MAILS_PER_HOUR --> such mails per hour go out server-wide;
  above that the mail silently stays out, the answer stays the same, and the
  log reports `name_taken_budget_exhausted`: `src/account/registration/registrationFlow.ts`
  — `security-across-cut-db`.
- Checking a household code (`redeem/pruefen`) 30/h per account —
  `household-join-db`.
- A household code links exactly one account: claiming it, the currency check and the link share one
  transaction under the household lock, so of two joins at once one wins and a refusal leaves the code
  usable; a used code answers like an unknown one — `household-db`, `household-join-db`.
- Every signed-in request counts into a budget per account: 1200<!-- = BUDGET --> units per
  5 minutes, a read call 1, a fetch from a service without a daily quota 5, a
  job start (PDF, import, export) 25 and in addition at most 20<!-- = JOB_BUDGET -->
  jobs per window; 429 `too_many_requests` with `Retry-After`: `src/http/apiThrottle.ts`,
  counted in the database (`api_budget`), so that all web processes see the same budget —
  `rate-limit-shared-db`.
- Guests of a share have no account: their requests count into a budget per share,
  300<!-- = GUEST_BUDGET --> requests per 5 minutes for all guest sessions together, for the
  value curve of the finances (`/share/finances/overview`, `/share/finances`) additionally
  30<!-- = GUEST_FINANCES_BUDGET -->; a walk through all views and dialogs needs less than
  a quarter of that (`share-guest-readonly-browser`); their image fetches count under
  the share, not in the owner's image quota: `src/shares/guestBudget.ts` —
  `guest-budget-db`, `image-proxy-guest-budget`.
- `GET /api/v2/setup/state` is reachable without sign-in and names only
  switches (database, APP_BASE_URL, TLS, CA, account, Rebrickable), the
  fingerprint of the CA and the download; accounts and keys are not
  in it, after `einrichtung_erledigt` only “done”. Without an administrator session
  the base URL and the start password are missing (“account” then only means “there is
  one”): `src/profile/setupStatus.ts`.
- Confirmation link: before redeeming, `POST /auth/email-bestaetigen/vorschau`
  names only the user name of the account (30/h per address), the page and its button
  name it; if several open registrations name the address, the
  mail without a name points to that — `email-new-db`, `email-confirm-browser`,
  `mail-foreign-text-db`.
- Data export (`GET /settings/export/data`): one per account (429) and two on the instance
  (503 with `Retry-After`); the archive is created in a short transaction as a file in
  `data/export-tmp` and then goes out without a database connection, for at most 10 minutes:
  `src/management/dataExport.ts`, `src/http/accountLimit.ts` — `data-export-zip-db`.
- Parts import 30/h per account, empty Rebrickable responses remembered for 10 min;
  currency change 5/h per account (each one brings the price run forward).
- Body at most 256 KB, only the PDF job 4 MB (path-exact before the
  general parser): `server.ts` — `upload-limits-db`.

### Data at rest
- The fingerprint of an `Idempotency-Key` contains no password, code,
  PIN or key fields and is an HMAC with its own subkey of the
  data key — `idempotency-secret-db`. An upload is not part of it, so a key on
  one is refused — `idempotency-db`.
- Secrets and voucher PDFs with the data key: `src/infra/secret.ts`
  — `secrets-encrypted-db`, `account-files-db`. If the key is missing, the start creates
  a new one only for a database that never had one (marker `data_key_in_use`
  in `run_state`); otherwise it refuses to start instead of silently making all secrets
  unreadable (`prepareDataKey` in `startup/database.ts`) — `data-key-missing-db`.
- Mail links without tokens in the logs: `src/mail/transport.ts`.
- Retention of addresses in `rate_limit_attempts` (sign-in brakes,
  `src/account/credentials/loginLimiter.ts`): the rows `login|<address>|<name>`
  and `login-adresse|<address>` carry since December 2026 an HMAC of the IP (IPv6 as /64)
  instead of the IP (`addressDigest`, like the share), the name likewise only as an HMAC, and
  are cleaned up after one day; older rows with plain text expire after their window
  of 15 minutes — `login-lock-db`. `login-bekannt|…` (priority of
  known sign-ins, 30 days) and `login-erfolg|…` (1 day) carry instead of the
  IP its HMAC with its own subkey of the data key; accounts appear
  as `konto:<id>` or as an HMAC of the name. Since “known” depends on the device cookie,
  they are called `login-known-device|…` and `login-device-success|…` and carry the HMAC
  of the device secret, never the secret or the address — `login-known-device-db`.
  The clean-up removes the old rows; every browser loses the priority
  once until the next successful sign-in.

### Supply chain (5)
- Actions by commit SHA, our own image and the bases we build on by digest — zizmor (`security.yml`), `release-guard.js`.
  The exception is the database: `compose.yaml` takes the official `postgres:18-alpine` by tag, so its fixes reach an
  installation without a release. The price: a new build runs there before our CI saw it. What limits it: no way out
  of the internal network, no capabilities beyond the start, a read-only file system. Trivy scans the tag every week and on every change.
  Dependabot proposes new versions: actions, Dockerfiles and the services in `compose.yaml` (`docker-compose`), npm and Gradle
  (`.github/dependabot.yml`), npm and Gradle at the earliest three days after
  release, base images two (`cooldown`). `image-updates.yml` merges a base-image PR by itself only when
  every commit is signed as Dependabot's, is a day old and all checks are green.
- The workflows themselves are checked by zizmor (job `zizmor` in `security.yml`, by hash from PyPI,
  offline, red from “low”): injection via `${{ }}`, credentials in the checkout,
  dangerous triggers, `secrets: inherit`. Exceptions are on their line with a reason
  (`# zizmor: ignore[…]`) or in `.github/zizmor.yml`; the signer no longer receives
  secrets passed through, it reads its keys only from the environments —
  `.github/scripts/release-guard.js`, `tools/release-paths.test.js` (app).
- `npm ci --ignore-scripts` from the lockfile (Dockerfile, CI); install scripts
  only selectively for the packages that have one (`npm rebuild esbuild`) —
  `dockerfile`. `npm audit --omit=dev` is red from `moderate` (web-ci.yml) —
  `build-tooling`.
- Images with provenance (SLSA provenance `mode=max`) and bill of materials (BuildKit
  with a scanner fixed by digest; npm as CycloneDX) on the image, plus
  `actions/attest-build-provenance` and `actions/attest-sbom` on the signed
  digest; verify with `cosign verify` and `gh attestation verify` (README) —
  `.github/scripts/release-guard.js`. compose.yaml takes the image only as a checked digest (`BRICK_IMAGE`,
  `scripts/ops/check-image.sh`) — `workflow-signature`, `image-check`.
- The test key `Web-App/test/fixtures/fetch-test.key` (with
  `fetch-test.crt`, self-signed, `CN=abruf-test`, SHA-256
  `25:B4:03:BD:C0:2F:3B:87:7B:DC:7F:B6:69:4D:C3:AF:FE:79:C1:42:C9:CE:DD:1E:C1:B2:6C:EF:F7:96:B3:BC`)
  has been public in the history since commit `227229e`. It was never
  productive: only tests (`fetch-helper`)
  start an HTTPS server on `127.0.0.1` with it and pass the certificate to
  their own client as `ca` — no image, no trust store, no
  configuration contains it. Despite the names in the certificate (`localhost`,
  `cdn.rebrickable.com`, `example.org`) it is public and must nowhere be
  entered as trustworthy; a device that shows it is being
  deceived. The history stays unchanged.
- PDF.js loads without eval (`isEvalSupported: false`) and without scripts in the PDF;
  the delivered files contain neither `eval(` nor `new Function(` —
  `pdf-zoom`.
- PDF.js as `pdfjs-dist` with an exact version; `public/vendor/pdfjs/` is a
  byte-identical copy written at build time. As a
  devDependency it is missing from `npm audit --omit=dev`; web-ci.yml therefore
  additionally checks it in the full `npm audit`.
- Build context without `.env`, `backups/`, `keys/`, `schluessel/`, `data/` — `dockerfile`.
- `app` and `jobs` run as `brickinv` without capabilities; `./data` is set up
  beforehand by the service `data-permissions` (`data-permissions.sh`) as root, without a network
  and with only `./data` mounted. As root it changes only `/app/data` itself
  (`chown -h`), creates subfolders and the marker as `brickinv`, and the
  repair step (`find -xdev … -exec chown -h`) follows no symlink of the
  service and stays on the volume — `entrypoint-start`, `compose-hardening`.
- `docker-publish.yml`: an image is created only from a commit with a green
  CI, also on a manual start (only `main`, a green run of `web-ci.yml` on exactly
  this commit, otherwise abort); upload and signing run in the
  environment `docker-hub` with approval. The tag on a manual start only via `env`
  and in Docker tag form — `workflow-tag`.
- Checkouts without stored credentials (`persist-credentials: false`),
  except in the two jobs that push a branch — zizmor (`security.yml`).
- `su-exec` in the runtime image with a fixed version — `dockerfile`.
- `.github/workflows/security.yml`: CodeQL (TypeScript, Kotlin), Trivy
  (dependencies, image), ZAP against the production server: baseline without and with sign-in
  (session cookie), API run with an app token. The
  third-party images from `compose.yaml` (Postgres) are read from the file by the run
  and checked with Trivy; a fixable vulnerability from high is red, unless it
  is listed with an expiry date in `.github/trivy-operation.yaml`. A digest that lags behind its tag is reported —
  `.github/scripts/release-guard.js`, `compose-operation`.
- Dependencies of the app: the job `android-dependencies` writes the Gradle lockfiles
  (`tools/dependency-locking.init.gradle`) and checks them with Trivy; it is the condition
  before signing (`security-green.sh`). The job `osv-scanner` additionally checks the same lockfiles,
  `settings-gradle.lockfile` and `Web-App/package-lock.json` against the
  OSV database (GitHub advisories); exceptions with a reason and expiry in
  `.github/osv-scanner.toml`. Both have a counter-check (log4j-core 2.14.1) that must be red,
  otherwise the run is red.
- `docker-publish.yml` builds without a cache (`no-cache: true`): the GHA cache on
  `main` is also written by the CI with all development packages. Before `cosign
  sign` Trivy checks the published digest; `web-ci.yml` checks the registry signatures after
  `npm ci` (`npm audit signatures`).

### View-only shares (5)

Flow and API: `docs/sharing.md`. Code: `src/shares/`, migration `0156-shares.sql`.

- **Two factors for the first access per device**: link (32 random bytes, only in the fragment, so
  not in server and proxy logs) and a code to the invited address (8 digits,
  15 minutes, five attempts). A forwarded link alone opens nothing. Only
  SHA-256 hashes of token, code (with the share ID) and guest session are stored; the code comparison runs in
  constant time, token and session are looked up by their hash.
- **GET consumes nothing**: the landing page (`GET /share`) and any mail scanner trigger neither
  code nor session; only `POST /api/v2/share/open` does that. The response says the same for an
  unknown token as for a valid one.
- **Throttles**: requesting a code 20/h per address and 5/h per share (no flooding of the mailbox via
  a forwarded link), confirming 30/h per address; in addition per share **and** address 3 codes/h and 4 wrong codes in
  15 minutes, forgotten after a right one, so that one stranger with the link cannot use up the guest's codes (`src/throttle`, `rate_limit_attempts`).
  Invitation mails (creation and “Send again” together) 10/h and 30/day per account, “Send again”
  additionally 3/day per share; otherwise the mail server would be a relay to freely chosen addresses
  (429 `too_many_requests`, `src/shares/owner.ts` — `shares-db`).
- **Names in the invitation**: the guest's name and the displayed own name are in the subject and
  text of the mail; for both the rule of device names applies (`deviceNameValid()`: no addresses,
  domains, quotation marks), otherwise 400 `share_name_invalid` or `share_owner_name_invalid`. Without
  an own name the server takes the user name, with dots in it as spaces — `shares-db`.
- **Lasting access of the account**: creating and extending require the step-up proof (session and
  app token alike); afterwards a mail to the owner reports the share with “That was not me –
  lock account”. Lock link, password change, “Forgot password”, deactivation and the other
  paths of `endAccesses()` revoke all shares — `share-lasting-access-db`.
- **Read-only, in the database**: the guest routes set no account frame; every transaction presents
  the guest session (`prove_share()`); the function checks session, revocation, expiry, idle time
  (30 days) and an active owner account; the app's guest check does the same check of the owner account
  beforehand and answers 410 `share_revoked` instead of empty lists (`share-lasting-access-db`). `row_security_account()` stays empty here, so
  no write rule applies; only the rules `share_read` (`FOR SELECT`) open the owner's rows,
  per area (`row_security_share_owner()`), plus from `user_settings` only currency and
  price guide, plus for “Sets” the own instructions (`instructions`, migration 0158). Vouchers,
  storage locations, price alerts, credentials, household and
  `users` have no such rule. `prove_account()` deletes a share proof and
  vice versa; the check before the COMMIT requires exactly the verified share.
- **Columns masked, in the database** (migration 0157): a guest reads sets, parts, figures, their purchases and
  the parts overview only via the views in the schema `guest_read` (same names,
  first in the `search_path` of the guest transaction). There the storage location is always `NULL` and purchase prices are `NULL`
  without “Show purchase prices”, as are purchase day and capture time of the purchases (`day`, `created_at`,
  migration 0159); quantity, condition and currency stay, as the count per entry needs them; the base tables no longer have a rule
  `share_read` for these tables. Only the runtime role may read the views, nobody writes (privileges in
  `postgres/app-role.sh`, plus a trigger that rejects every write attempt — `shares-db`).
- **Own projections**: every area has its own fields (`src/shares/views/views.ts`,
  `viewsFinances.ts`), in the shape of the owner routes, but named field by field: no storage locations,
  notes, sources, price alerts, vouchers, account or household data; purchase prices, purchases
  and their days, cost basis and profit only with “Show purchase prices”. Whether the owner has a set of the
  wanted list only if the share shows their sets. The catalogue block of a wanted set
  comes from the server's tables, without a request to BrickLink and without an image download.
  A share shows only the own account, no sub-accounts (`guest-views-db`).
- **Owner routes stay closed**: the guest page shows the owner's views, but every
  read request goes via a table to a guest route (`public/js/generic/guest-api.js`); every
  other request and every write is answered by the page itself with 403, without a request
  (`generic/api-raw.js`). Whatever writes (the offline-locking rule, `writes()`) and every area
  `[data-owner-only]` is hidden, including what is drawn later (`generic/read-only.js`) —
  `share-guest-readonly-browser`. A guest read triggers nothing for the owner: no
  price job, no parts overview, no BrickLink numbers (`guestReading()` in
  `src/infra/accountContext.ts`).
- **Immediate end**: revocation deletes guest sessions and code; expiry and revocation answer
  the next request with 410, an unknown session with 401.
- **Image proxy only for images of the share**: every successful response of a guest route is searched for
  image addresses before sending (CDN address or proxy path); their key (the
  proxy's cache key) goes into `share_image_grants` (migration 0160, per share, dropped with
  it). `/api/v2/img-proxy` with a guest session delivers only such addresses; any other is 403. The
  rule follows the responses instead of a list of image columns: a new field of a guest projection
  is thus covered without a second list. Local images (`/images/…`) stay catalogue
  (`src/shares/imageGrants.ts`, `loginOrGuest(…, { proxy: true })` — `guest-image-proxy-db`).
- **Access log**: it keeps the 50 newest entries per share and event; “opened”
  is written by `GET /share/info` at most once per guest session and hour (only when the request
  renews the session). The owner sees the ten newest sign-in events (code sent,
  device confirmed) and next to them the ten newest openings: repeated opening does not push out the
  confirmation of a new device — `shares-db`.
- **Browser**: cookie `__Host-bim.share` (httpOnly, SameSite=Strict, Secure, ends with the
  share, guest secret encrypted with the data key — `shares-db`); it counts for the origin check like the session. The guest page is a separate
  page (`views/share.html`, `<html data-guest>`) built from the app's templates without their writing
  controls, without inline script (CSP and Trusted Types like the app), with
  `Referrer-Policy: no-referrer`; the token leaves the address bar on load.
- **App**: `Authorization: Share <guest_token>`; the hand-over from the browser names the app's
  package explicitly (`intent://share/<host>?h=…#Intent;scheme=brickinventory;package=ch.brickinventoryapp`),
  so that no other app receives the link. Own scheme instead of `https`: an https filter would have to
  accept every host. Because another app can still register the scheme, the app link
  carries no token but a sealed reference that the server exchanges for the token only once and for two minutes
  (`src/shares/handoff.ts`); the share then belongs to the first device
  that confirms its code (`share_bound_elsewhere`). The app checks host (without userinfo), port and token form and speaks only `https`;
  with `fp` it pins the root as with QR pairing, otherwise the system trust applies, and a name that
  resolves to a private, loopback or link-local address is rejected (`PublicOnlyDns`).
  A link chooses its server freely and can arrive on top of a running account session: if the
  host is neither the account's own server nor that of a stored share nor already
  confirmed, the code step first names it as «Fremder Server» (foreign server) and sends nothing before the yes
  (`ForeignHostTest`, `ForeignHostsTest`, `Android-App/docs/APP-LINKS.md`).
- **Instructions**: a guest with “Sets” sees for a shown set the same instructions as the
  owner: the catalogue instructions (`shared_instructions`) via
  `GET /api/v2/share/sets/:setNumber/instructions/:id`, the own ones (table `instructions`,
  rule `share_read` only for “Sets”) via `GET /api/v2/share/sets/:setNumber/uploads/:id`. Each
  route takes only one row of its table for a set the share shows, and only the file
  that this row names (under `data/instructions/` or `data/uploads/`, via `safeDataPath`), as an
  attachment with a `sandbox` CSP as for the owner. Under `data/uploads/` there are only own instructions;
  vouchers lie encrypted under `data/vouchers/` and no guest route reaches them. Range requests of the PDF viewer do not count against the guest budget,
  the first request of a file does (`guest-instructions-db`).
- **No share without a mail server**: the code would have no second way to the guest.
- Tests: `shares-db` (flow, throttles, views, isolation in the database, read-only),
  `guest-views-db` (every guest route against marked data of the owner), `guest-instructions-db`
  (instructions), `shares-browser` (guest page, hand-over to the app, owner page),
  `share-guest-readonly-browser` (nothing writing, only guest routes),
  `share-guest-parity-browser` (the same reading controls as for the owner).

## Operation

- **Rate limiting in front of everything:** the app allows per client address at most 120 requests per minute on all
  open POST paths together and answers 429 above that, before it reads a body. This keeps off a password list, not a
  household behind one address or the QR polling; the finer limits (failed attempts per address and name, daily
  limit, gate for concurrent checks, `ipThrottle()` per route) come after it — `public-entrance-db`. Each web
  process counts for itself. Whoever wants to lock out addresses for longer puts fail2ban on the access log of the
  reverse proxy and blocks in the host's firewall, not in the container.
- App and jobs connect as the runtime role `brickinventory_app` without
  superuser, CREATEROLE or CREATEDB rights and without membership in
  `pg_execute_server_program` & co.; it may only read and write rows,
  advance sequences and create temporary tables (from PostgreSQL 17
  also MAINTAIN for VACUUM/ANALYZE), no DROP, ALTER or CREATE. Database,
  tables and functions belong to the migration role
  `brickinventory_migration`, whose password only the one-off service
  `migration` knows (first start, migrations, restore); default privileges give
  the runtime role the row privileges on every new table. The superuser
  is known only to Postgres and the one-off services `db-roles` (before the
  migrations) and `db-grants` (afterwards), both with `postgres/app-role.sql` from
  the signed app image (`startup/databaseRoles.ts`). The script grants all privileges
  to these roles; `db/base.sql` contains none, and as long as
  the runtime role could read `password_hash`, the app does not start. If
  the app does run as superuser, the start warns — `db-role-db`,
  `base-grants-db`, `compose-hardening`.
- `db-roles` runs as superuser in a database that belongs to the migration role.
  Hence a fixed `search_path=pg_catalog,pg_temp` and `role=none` right at
  connection (PGOPTIONS), only `pg_catalog.` functions, first
  `ALTER DATABASE … RESET ALL` and `ALTER ROLE <app> … RESET ALL`; with active
  event triggers it aborts — `db-role-db` (reproduces the attack with its own
  `set_config` and operator). Whoever opens `psql` as superuser in this
  database themselves sets `PGOPTIONS='-c search_path=pg_catalog,pg_temp'`.
- `scripts/ops/restore.sh` loads the dump as the migration role, in one
  transaction; functions and check rules from the dump never run as
  superuser — `backup-restore-db`.
- The same transaction ends every access the backup would revive (`scripts/ops/revoke-restored-access.sql`):
  app tokens, device and request keys, step-up approvals, pairing codes, guest sessions and codes, invitations,
  announced administrator takeovers, reset links and pending address changes; the session version rises. The
  services stay connected during a restore, so a later step would leave a gap. `--keep-access` skips this
  for a plain move — `backup-restore-db`.
- Session secret and all database passwords only as Docker secrets
  (`./secrets/`, folder 700, `scripts/ops/setup-secrets.sh`); no
  service receives them as an environment variable (`docker inspect`) —
  `compose-secrets`, `secrets-set-up`, `db-role-db`. Plain text
  only as a deliberate exception (uncomment port 3000 in `compose.yaml`,
  `COOKIE_SECURE=0`).
- Postgres is attached only to the internal network `db-net` (without a way out),
  writes only into data and socket (`read_only`); every tmpfs is `noexec`,
  `nosuid`, `nodev` and limited; every service writes its Docker log
  with `driver: local`, at most 5 × 10 MB — `compose-operation`.
- `migration` is likewise attached only to `db-net`; `keys` and `data-permissions`
  run without a network. `app` and `jobs` need the internet; the way into the home network can optionally be blocked by a `DOCKER-USER` rule on
  their fixed subnet (UPGRADE.md#heimnetz-sperre) — `compose-hardening`.
- Several web processes per database: the budget per account and PDF tickets count in
  PostgreSQL (`api_budget`, `pdf_tickets`, migration 0135), as do the sign-in and
  voucher brakes; the account gates count uploads, streams and exports across the processes with
  advisory locks, only the queues for heavy reads (catalog pages, finances) and CDN images guard the individual process
  (UPGRADE.md#mehrere-web-prozesse) — `web-two-instances-db`, `account-slots-shared-db`.
- Without `NODE_ENV` all production rules apply (start bans, superuser
  ban, hidden 5xx texts, secure cookie); only `development` and
  `test` relax them — `operation-without-node-env-db`.
- The data key can be changed (`scripts/ops/rotate-data-key.sh`,
  `DATA_KEY_ALT_FILE`); the start rewrites everything with the new one —
  `data-key-switch-db`.
- Deleted accounts also disappear from the copies `vor_migration_*`; these
  expire after 30 days, the administration log after one year —
  `account-delete-traces-db`. Backups do not contain sessions,
  sign-in counters and log rows — `backup-restore-db`.
- No database tool in the browser — `compose-operation`. For looking things up, `psql` serves as the read role
  `brickinventory_lesen` in the Postgres container. The read role reads only an
  allow list per table (`read_columns` in `postgres/app-role.sql`): a new
  table or column stays unreadable until it is listed there; tokens, sessions,
  password hashes, TOTP, setting values and voucher PINs are not
  in it — `db-role-db`.
- `scripts/ops/restore.sh` unpacks a data archive only if it consists of files and
  folders under `data/` (`scripts/ops/check-archive.sh`) — `restore-archive`.
- Containers without capabilities except the necessary ones, `read_only`,
  `no-new-privileges`, and with limits for memory, processes and CPU
  (`mem_limit`, `pids_limit`, `cpus`) — `compose-limits-key`.
- The data key is created by the one-off service `keys`
  (`create-keys.sh`, without a network); app and jobs see it only read-only —
  `compose-limits-key`. It creates no new one as long as `./data` contains data
  or a key lies under an old name; it takes over the old name `datenschluessel`
  unchanged (UPGRADE.md#schluessel-ordner) — `data-key-rename`. Back it up separately from `data/`, otherwise
  secrets and voucher PDFs of a backup are not readable.
- The server reads secrets from files (`SESSION_SECRET_FILE`,
  `PGPASSWORD_FILE`, `DATABASE_URL_FILE`, `ADMIN_PASSWORD_FILE`) —
  `secret-files`.
- Backups are always encrypted with age to public keys
  (`./backup-recipients.txt`), without plain text next to them; without recipients no
  backup, except with an explicit `BACKUP_PLAINTEXT=yes`. The private
  key does not lie on the server — `backup-encrypted`.

## Android: resilience (MASVS)

**Distribution:** the app is distributed through Google Play (Play App Signing) and as a free version without
Google services on the GitHub release, with its own key (`FOSS_*`, `docs/RELEASING.md`), built
without secrets and cache, signed only by the script on `main`, attested; its certificate is in
`ANDROID_FOSS_CERT_SHA256` and, for operators with users of this version, belongs in
`PASSKEY_ANDROID_CERTIFICATES`. Google signs the delivered app with the
app signing key generated by Google (`A9:AE:57:70:…:DD:0F`); neither the owner nor GitHub holds it. The server
accepts passkeys and the device key only from apps whose certificate it knows: the published
ones are built in (generated from `Android-App/tools/release-certificate.sha256`; the former own
key stays there until no GitHub version is in use any more), `PASSKEY_ANDROID_CERTIFICATES` adds
others, and `only:` in front replaces the built-in ones. So `/.well-known/assetlinks.json` answers
on every server and names the published app: it grants that app the use of passkeys for this host
after a prompt by the system, no access. Whoever runs the server already trusts the same
publisher's code; what is added is that Google holds the app's signing key. Without the default,
every app access of an operator who did not know the variable would have stayed unbound. The CI signs the bundle only with
the upload key (docs/ANDROID-RELEASE.md step 6). The app neither installs nor checks
updates itself (`REQUEST_INSTALL_PACKAGES` is missing, see “Known residual risks”). The
GitHub release of a tag carries only the free version; what is attested (Sigstore) is the
delivered bundle and this APK.

The target is **MASVS L1 without RESILIENCE (profile “L1”, not “R”)**, with individual
L2 measures where account data lies (sec17 B-N11):

- No root, debugger, hook or Play Integrity detection and no runtime comparison
  of the own signature. The app is open source; whoever examines it on their device
  is usually its owner. Such checks can be bypassed with Frida or Magisk
  and would lock out users of custom ROMs without protecting data.
- What they were meant to protect is handled elsewhere: the server checks every
  access; token and local stores are encrypted in the keystore or with a key
  wrapped by it, and this key is renewed at sign-out; Android only accepts an update
  with the same signature, and it comes only through Play; PDFs from
  third parties are rendered by an isolated process.
- R8 shrinks and renames, the API models too; keep rules only where
  reflection or the framework require it (`Android-App/app/proguard-rules.pro`).

- **MASVS-R is not targeted, Play Integrity is not built in — also under Play
  (as of 8 Dec 2026):** distribution via Play does not change the reasons.
  1. *Who checks:* an integrity verdict can only be decrypted and checked by whoever has the key of the
     Google Cloud project behind the Play account. But the server runs at every
     operator's own site; each would need this key (then it would no longer be a secret)
     or would ask a service of the developer for every check (a central
     service that the project deliberately does not have).
  2. *Whom it locks out:* devices without certified Google services (GrapheneOS, /e/, custom
     ROMs) do not pass `MEETS_DEVICE_INTEGRITY` and would lose sensitive steps.
  3. *What it reports:* every check gives Google device signals and the time of use.
  4. *What it would add:* for the data, integrity counts at sensitive steps,
     and the server checks it itself, not bypassable in the app: it accepts the device key of the
     step protection only with key attestation (TEE or StrongBox,
     device lock, app package and signature, locked bootloader and verified
     boot from RootOfTrust, no revoked chain, optionally a minimum patch level;
     see “Sign-in and session”). The signature checked is that of the app signing key;
     Play signs with the one generated by Google, so `PASSKEY_ANDROID_CERTIFICATES`
     must accept it. A Play licence check (“installed from Play”) protects no data.
  Sensitive steps (administration, second factor, voucher PIN of an access with a key)
  thus only work from an unmodified device with the genuine app; vouchers of an access
  without a key only with a step-up proof (see above).
  Not covered: reading and changing on a rooted or hooked
  device outside these steps (display, stock) and a
  vulnerability in the device itself that RootOfTrust does not reveal. To be decided anew as soon as the
  server can check integrity verdicts without the operator's Google account.
- **The app lock is a privacy screen for the interface** (N3): it covers the app
  after the chosen time in the background and requires the
  device lock or biometrics to continue. On a fresh install with a screen lock it is set to
  5 minutes, and the setup offers it; an update changes nothing. It encrypts nothing additionally and does not stop
  background work (outbox, price alert, widget fetch). The data
  is protected by the keystore (token and stores only while the device is unlocked) and the
  step protection on the server; the widget hides amounts as long as the lock
  can take effect. When it is switched on, the app overview shows no preview image
  (from Android 13 `setRecentsScreenshotEnabled(false)`, below that FLAG_SECURE),
  independently of “Hide preview”. Views with purchase price or collection value
  (finances, set detail, purchases, part detail, the guest views with values) always block
  screenshots and recordings (`PrivacyShield`, `FinanceSecureWindowTest`).
  The keys of token and stores depend on the device lock, not on the app lock
  (`setUnlockedDeviceRequired` in `core-security/…/TokenVault.kt`): without a screen lock
  the keystore does not protect them from someone holding the unlocked device, and the
  app lock alone only holds up the view of the interface. For such devices there is the
  **app PIN** (Settings → Security): a key derived from the PIN with PBKDF2 additionally
  wraps the store key (`AppPin.kt`, `PinVault`); from the third failed attempt the app
  waits, the tenth deletes the local data and signs out (`AppPinTest`).
  The “strict lock” additionally binds the store key to a fresh authentication
  (`Android-App/docs/SECURITY.md`, “Strict lock”); on a fresh install with a screen lock it is on,
  an existing installation is offered it once.
- **No revocation check under a private pin**: if the pin of an own root applies (internal
  CA from the QR code or a confirmed first contact), the app checks the chain up to it without
  revocation lists or OCSP (`isRevocationEnabled = false` in `chainMatchesPin()`,
  `core-security/…/PinTrust.kt`); an internal CA publishes none. A certificate of this CA
  withdrawn by the server but still valid is therefore accepted by the app as long as
  its chain reaches the pin. The remedy on suspicion is a new key of the CA
  and pairing again; under a public pin the
  device's system check applies.
- **Release signature** (N5): the app signing key does not lie with GitHub, only with Google
  Play (Play App Signing) and offline with the owner. The server trusts its signature via the
  key attestation of the step protection; whoever captured it from an environment could sign
  updates that servers and devices accept. The CI no longer signs an APK, only the bundle,
  and that with the upload key from the environment `release`; if it is missing, the run aborts
  (`release-keys.sh`) — `ci-scripts.test.js`, “a real release signs the bundle only with the
  upload key”. A bundle with the app certificate is stopped by *Bundle und APK prüfen*
  (`release-check.py bundle`, `release-check.test.js`); every secret is used in exactly one
  step (`release-guard.js`). That the owner may grant their own approval (`prevent_self_review` off)
  is reported by the workflow as a warning, unless a *Wait timer* of at least 30 minutes is set
  (`env-protected.sh`): a deliberate decision of the one-person project; a hard condition
  would block every release as long as there is no second person. What the owner does once for this
  (store the upload key and Play service account, delete old secrets and the environment
  `release-beschreibung`, wait timer or second reviewer): `docs/ANDROID-RELEASE.md`,
  “Switch-over of 17 Dec 2026” and part 1, steps 1, 6 and 7. The residual risk is
  below (“Updates of the Android app via Google Play”).
- **First contact and a new server key under a public CA** (review
  476e4a4, M1; in-depth review A-S-5): on every Android version only with a confirmation
  from a second source — the web app's QR code from the signed-in screen (certificate code
  in the menu under the name → Android app → Server certificate or a sign-in code with `leaf`, both over all
  32 bytes) or the typed-in fingerprint (last 32 hex characters). When pairing with
  a code whose `fp` the app does not know yet, a short comparison is enough: after the scan the app draws
  six random digits, and the web app answers for its own key with
  six digits from SHA-256 over `fp` and the number (`POST /auth/qr-pairing/:id/compare-code`,
  `shared/pairing-compare-code.json`). A planted code has fixed its key before the
  number and matches with 10⁻⁶ per attempt (computed in advance at most around 10⁻⁵); whoever
  taps “Matches” without looking checks nothing — the residual risk of every short comparison. A tap is
  never enough, also from Android 16 on: it is not established that the system enforces Certificate Transparency on the app's
  own TrustManager path
  (`CertificateUnresolved.transcriptNeeded`; a device test would need a publicly
  trusted chain without SCT). A new server key never applies silently, not even under
  an intermediate certificate seen before (`checkSheet()` in `PinTrust.kt`,
  `CertificatePinTest`): whoever briefly controls DNS or the DynDNS name would get a
  certificate there. A new key only applies silently via a code with `fp` from the signed-in
  screen. The reverse proxy should keep its key on renewal
  (UPGRADE.md#schluessel-behalten), so that the question stays rare and conspicuous.
- **Data on the device** (N1, N3): address, user name, origin of the token,
  widget figures and sign-out jobs lie under a keystore key that
  only works while unlocked; a key without this condition remains only for pins
  and the user CA switch, because every TLS connection needs them. Details
  and reasoning: `Android-App/INVARIANTS.md`, “Data on the device”.

### Strengthening release approval (guide for the owner)

Today one person with access to the GitHub account and the environment `release` is enough to
deliver a bundle to Play; what Play gives to the devices is decided by the track
(`PLAY_TRACK`, default `internal`) and, for production, the release in the Play Console.
Three ways turn this into more than one hurdle; each can be introduced on its own.
The owner discusses workflow changes for this beforehand; they are listed here only as a proposal.

1. **Upload key offline** (`docs/ANDROID-RELEASE.md`, step 6): the
   app signing key already does not lie with GitHub. Whoever also wants to take the upload key
   out signs the bundle offline and delivers it by hand in the Play Console;
   a captured account then no longer delivers a bundle that Play accepts. Until then
   the *Wait timer* in `release` slows things down (step 1).
2. **Second reviewer.** Enter a second person (own account with two-factor authentication) under
   *Settings → Environments → release* as
   *Required reviewer* and switch on *Prevent self-review*; the warning
   “Selbstfreigabe” (self-approval) in the run *Bundle signieren* is then gone. The second reviewer only
   approves if tag, commit and changes match an announced version.
   *Allow administrators to bypass* stays off (the workflow checks it).
   - Check: `gh api repos/<owner>/<repo>/environments/release --jq '.protection_rules'`
     shows `"prevent_self_review": true` and the second reviewer.
   - The second reviewer gets read access to the repository, no write access: they only
     need to approve, not push; *Deployment branches* stays on `main`.
3. <a id="holding-window-in-play"></a>**Holding window in Play.** The job `play` delivers into a test track (`internal`); the owner
   promotes a version to production in the Play Console only after 48–72 hours,
   preferably as a staged rollout. This leaves time to notice an unexpected version
   (mail from the Play Console at every delivery) and to halt it before it reaches
   devices. Drawback: an urgent fix takes just as long or needs a deliberate manual step.

Order by effect: 1 takes the key away from GitHub, 2 requires a
second human, 3 gives time to notice. A key in an HSM or cloud KMS
for the upload signature remains a decision about infrastructure.

Details: `Android-App/docs/SECURITY.md`, sections “Tamper protection” and
“Data on the device”. A change to this decision belongs here.

<a id="bekannte-restrisiken"></a>

## Known residual risks

- **A restore brings back what a backup knows:** passwords, second factors and passkeys changed or removed
  since, roles, household members and guest shares revoked since (their guests still need a code from the
  mailbox). Ending these too would lock out the accounts or destroy their settings; `restore.sh` names them at
  the end, and the operator sets new passwords after a break-in.
- **Web system role across accounts:** no `BYPASSRLS` (0183), no policy and no table
  with row security (0221–0225): accounts, access, devices, household and jobs only via
  functions of the owner, one account or hash per call, lists only for verified
  administrators. Code execution in the web process therefore fetches password hashes only account by account
  via the sign-in function (name by name; argon2 runs in the app, the database cannot check the password
  itself), and token hashes no longer at all. Which calls take a system frame is pinned by
  `scripts/checks/system-frames.json`.

- **Share: link and mailbox**: whoever has the link and reads along in the invited person's mailbox
  (forwarded mail including the code, shared mailbox, taken-over account) sees the
  shared areas until revocation or expiry. The access log and “Devices” in the
  list show the owner new devices; the share is read-only.
- **Share: the guest shut out**: whoever has the link and several addresses can still use up the five codes per hour or
  the five attempts of a code, and the invited person waits. Nothing is opened that way. “Send again” makes a new link
  and ends the old one.
- **Share: server on the internet**: so that guests can open from outside, the server must be reachable under
  `APP_BASE_URL` from the internet. Sign-in and API are then reachable from there as well;
  the throttles, the second factor and `TRUST_PROXY` (operation) then act as
  protection without a LAN.
- **Share: code offline**: whoever reads the database can guess an eight-digit code from its
  hash in seconds; but it is valid for only 15 minutes and needs the token, which the database
  likewise only knows hashed.
- **Share: guest session of older apps not device-bound**: new app versions bind the
  guest session on confirmation to a separate key per share (`request_key`, migration 0163);
  every request then needs `X-Request-Proof`, and a copied `guest_token` opens nothing
  (`share-guest-proof-db`). Without attestation: the key binds to the device that confirmed the code,
  not to a verified app — whoever has the code can confirm anyway. Sessions
  of older apps without a key remain valid during the transition, but end after 7 instead of 30 days without
  use; the owner sees them under the share (“without device key”) and revokes them. From
  `REQUEST_PROOF_REQUIRED_FROM` they end, and an app confirmation without a key is rejected.

- **First pairing of the root certificate**: whoever intercepts `/ca.crt` at the first
  installation on a device can slip in their own root.
  The remedy is comparing the fingerprint with the one on the server
  (UPGRADE.md#wurzelzertifikat). The app is not affected: it receives the
  fingerprint via the QR code from the signed-in screen.
- **Reach of the internal CA**: a device that installs the root
  trusts it for every address the root does not exclude. Whoever captures its key can
  fake any page to these devices. The app trusts only the pinned
  key. Name constraints on the operator's own root are the remedy; the README recommends them, nothing enforces them.
- **Server proof and a stolen database**: the key of the proof is the token hash the database stores. Whoever reads
  it (a decrypted backup, for instance) and also redirects the connection with a valid certificate for the name can
  prove themselves to the app and then receives its token. Before, the dialog stood in the way. After such a
  theft revoke the app accesses; a new sign-in makes a new key.
- **Server proof and the inside of the network**: the proof trusts whoever answers at `TLS_PROOF_ADDRESS`, without a value
  at the address in `TRUST_PROXY`. In the Docker network of `compose.yaml` that is the fixed address of the reverse proxy. An address the operator names must not lead over a
  network others can redirect, and it must be the machine whose certificate the app sees, or the app reports another
  server.
- **Plain text**: whoever publishes port 3000 again sends
  password and session unencrypted in the browser. The Android app connects only
  via HTTPS; it rejects an `http://` address.
- **Tokens in the overlap window**: after an exchange the old token stays valid
  for up to 5 min (until the first use of the new one). If the response is lost
  and 5 min pass, the app must be paired again.
- **Stolen device until the maximum lifetime**: a stolen device that keeps exchanging
  stays signed in until it is removed in the device list or `TOKEN_MAX_DAYS` from
  sign-in expires. A merely copied token no longer exchanges for a family with a
  request key (proof needed); without a key it still does.
- **Families without a request key**: older apps, access from before the update, devices without key
  attestation (open bootloader, custom ROMs; unless `REQUEST_KEY_WITHOUT_ATTESTATION` binds them) and tokens created in the web app do not
  sign. For them the following still applies: whoever copies the token reads and writes, and can
  exchange it themselves until the real device comes back with the old one (reuse then locks the
  family). Limited by the fixed maximum lifetime, the notice mail on a new device and the
  device list. For bound families the following remains: malware with the app's UID can use the
  keystore key like the app (not read it out); it then acts from the device
  as long as it runs there. And: whoever has the token already within the first ten minutes after sign-in
  can deposit their own request key before the app; the app then receives
  `device_key_exists`, its requests fail and it signs out. The intruder stays
  until the access ends in the device list (notice mail “New sign-in” as before).
- **Daily limit on unknown devices**: 50 failed attempts by a stranger
  lock the password sign-in without a second factor for one day on every
  device the owner has not yet signed in with (new browser,
  deleted cookies, the app). Known browsers, passkey, the release link
  of the mail and “Forgot password” stay open; the mail to the owner
  reports the limit.
- **Known browsers and the sign-in brake**: a browser that has signed in with
  the account in the last 30 days (device cookie) is exempt from the lock per address across all names (30 in
  15 minutes) and from the growing wait time per account (`loginAllowed()` in
  `src/account/credentials/loginLimiter.ts`). Whoever steals the device cookie inherits this exemption; what still
  applies then is the lock per address and entered name (5 in 15 minutes) and the daily limit
  of 50 failed attempts, which every known browser counts on its own. A stranger behind the same
  address (NAT, proxy) does not inherit it. Flow:
  [security-flows.md](security-flows.md#1-sign-in-in-the-browser-password-totp-passkey).
- **Second factor can be switched off**: without an entry `REQUIRE_SECOND_FACTOR=all` applies
  (`factorDefault()` in `src/infra/config.ts`). Whoever sets `admins` lets normal accounts in with the
  password alone; operation then starts only with `REQUIRE_SECOND_FACTOR` in
  `PROTECTION_OFF_CONFIRMED` (`startBans()` in `src/infra/configChecks.ts`, `protection-off`). An account without TOTP can sign in with a passkey OR a password;
  only “Passkey only” switches off the password. Passkeys need a name in `APP_BASE_URL`
  (no IP address).
- **“Passkey only” and the mailbox**: whoever reads the mailbox can revoke all
  passkeys via “Lock account” and set a new password with “Forgot password”; afterwards the
  password applies again. This is the way back for an owner who has lost all passkeys, and it is as
  strong as the mailbox (as before “Passkey only”).
- **Household after an intrusion**: “Forgot password” and “Lock account” only dissolve
  the link upwards (parent accounts that see this account) and open invitations.
  Sub-accounts that the intruder attached to this account stay; they see nothing
  of this account, and the notice mail to every sub-account reports the joining.
- **Data key in the same container as the app**: the containers `app` and `jobs` read the
  key at start and keep it in memory, because they encrypt and decrypt secrets, voucher PDFs,
  cookies and HMACs with it. Whoever executes code in the web or jobs process or takes over the
  container thereby has the key and everything it protects; no storage mode
  (file, Docker secret, environment variable) changes that. The key protects database dumps,
  backups and a captured database role, not a captured app process; against that
  stand the hardening of the containers (`read_only`, no capabilities, no new privileges) and the
  narrow database roles. An external key service (KMS/HSM) would be the remedy and is deliberately
  not planned for a home server.
- **Data key on the same machine**: the key is the Docker secret `data_key`
  (default of `compose.yaml`), source `secrets/data_key` or, in older installations,
  `keys/data-key` (`DATA_KEY_SECRET_FILE`), in both cases on the server. Whoever has the whole machine
  also has the secrets. The key lies only as a secret file under `/run/secrets` in
  exactly the services that need it, in no volume, and a missing secret stops the start
  instead of silently creating a new key. If it does lie in `data/`, `setup-secrets.sh`,
  the `keys` service and the server refuse to start, unless `PROTECTION_OFF_CONFIRMED`
  names `DATA_KEY_FILE`. A backup does not reveal it: `backup.sh` never takes the key
  along, and README/UPGRADE require excluding `keys/` and `secrets/` from folder backups
  (UPGRADE.md#datenschluessel-secret) — `compose-secrets`, `secrets-set-up`, `protection-off`.
- **A captured session is enough for the collection, not for lasting access**: whoever has an open
  session or an app token (with a request key only together with the device) reads and changes the collection, ends other access
  and uses administrator routes (token only with scope `voll` and the device's step release) —
  as long as the session lives. They can no longer take over or entrench themselves: email,
  password, second factor and deletion require the step-up, as does every new lasting
  access (app token, QR access, passkey, joining a household). Without a second factor the
  proof is the password — whoever captures it together with the session (phishing) gets
  further; therefore the interface recommends the second factor. Compensation: notice mails
  (new access, passkey, password change, 2FA, household, new address to the old one with
  “That was not me”), idle and maximum lifetime of the session, the administration log
  and “Forgot password”.
- **Secrets on the same machine**: `./secrets/` is only open to its
  owner; whoever is root on the server reads them anyway.
- **Request rates**: on the open paths the server limits size and
  speed of the body and 120 requests per minute per client address (see “Operation”), but that does not limit
  concurrent sign-ins. Many addresses at once (botnet) stay below that; the number of
  concurrent password checks is therefore limited by the server (gate with
  priority for known sign-ins, 503 on overload): a distributed flood
  slows the sign-in down for everyone instead of occupying the server.
- **Old stock in the image cache**: images that were loaded before this version from details
  of a client stay until they are loaded again.
- **Third-party quota**: non-administrators together get at most half;
  an administrator or a background run can still use up the rest.
- **Cached session version**: if more than one web process runs,
  another process sees an ended session as ended up to 5 s later
  (in its own process immediately).
- **ZAP**: the baseline run sees the public pages; a second run with the
  session cookie of a throwaway account (`.github/scripts/zap-session-scan.sh`) the pages after
  sign-in, the API run with an app token the routes from `docs/openapi-v2.json`. All passive or
  against a fresh server; there is no active scan of the web interface.
- **Shared instructions**: `shared_instructions` applies server-wide per set number. They are delivered
  only for sets in one's own stock; but whoever records a set whose instructions someone had already loaded
  sees them immediately instead of after the fetch and thus learns that another
  account had recorded it at some point (not which, not when). Accepted: instructions are public, and
  reloading them per account would cost every household the quotas of the sources.
- **Container images** (`postgres`, ZAP)
  are fixed by digest and therefore age; Dependabot proposes new versions
  (not for ZAP and the service containers of the workflows). An accepted vulnerability
  in `postgres` is listed with an expiry date in `.github/trivy-operation.yaml`. The database
  runs on the official image as it is: a fix in an Alpine package arrives only with the next build of that image.
- **Administrators can reset any account**: an administrator can reset password and
  second factor of any account. This is capped by the
  administrator's sign-in, a notice mail to the owner
  and all administrators and the administration log; it cannot be prevented,
  only detected.
- **Updates of the Android app via Google Play**: the app installs no packages
  itself and does not request `REQUEST_INSTALL_PACKAGES`; the check of the finished
  APK (`tools/manifest-permissions.txt`) is red as soon as the permission
  reappears. Residual risk: whoever captures the Play account or the environment `release` (where
  the upload key and the Play service account lie) can at most deliver a bundle signed with the upload key
  into a test track; only the owner promotes it to production in the Play
  Console, and Google resets the upload key on request. Nobody reaches the app signing key
  that the server trusts via GitHub: it lies only with Google and offline with the
  owner. Since only Play delivers, there is no second way onto the devices any more on which
  an outdated or planted APK could depend; earlier GitHub releases with an APK stay
  unchanged but receive no new version.
- **Step-up without a second factor is the password**: whoever captures session and password together
  (phishing page, malware in the browser) passes the step-up. With TOTP or
  “Passkey only” not. Compensation: notice mail with “That was not me – lock account” after
  a password change, a switched-off factor and every new lasting access, the mail to the old address with “That was
  not me”, the confirmation brake per access and account with a mail to the owner.
- **Passkey as step-up only with a second factor, also in the app**: as in the web app,
  the app offers the passkey in the step-up dialog as soon as the second factor is active
  (Credential Manager with the server's `second_factor` options, rpId checked against the
  registered server address: `PasskeyStepUp.kt`, `StepUpGate`, `StepUpDialog`) —
  `PasskeyAddTest`. Without a second factor the step-up is the password (see above).
  Deleting the account also exists in the app, with the same step-up (Menu → Account).
- **Passkey as step-up proof only with a second factor**: creating and deleting always require
  the step-up (without TOTP the password); but a passkey counts as proof for a step-up
  only with an active second factor.
- **The administrator's emergency exit** (removing an account's second factor) remains a
  takeover by an administrator: effective only after 24 hours, with a mail and a cancel link to
  the account, a mail to all administrators and an entry in the administration log.
- **Signed lock link**: “Lock account” is valid for 7 days and once (after restoring
  from a backup the record of its use is missing: the counters are not backed up); whoever reads the
  owner's mailbox can lock the account (not take it over: the way back is only via “Forgot
  password” to the same mailbox).

### Compensating controls at a glance

| Residual risk | Control that limits it | Where checked |
| --- | --- | --- |
| Captured session or app token | step-up for email, password, 2FA, account deletion and every lasting access (token, QR, passkey, household); idle and maximum lifetime; “end other sessions”; session version; app token with a request key only with the device's signature | `step-up-db`, `session-version-db`, `session-idle-db`, `request-proof-db` |
| Captured password | second factor (mandatory for all accounts, default `REQUIRE_SECOND_FACTOR=all`), “Passkey only”, daily and account brake, no `voll` token from the password alone | `second-factor-db`, `login-daily-limit-db`, `full-scope-token-db` |
| Unnoticed account change | notice mails with “That was not me” (address) and “Lock account” (password, 2FA, new access, household) | `email-not-me-db`, `account-lock-db`, `account-lock-more-notices-db`, `access-hint-db` |
| Administrator as attacker | 24-hour announcement, mail to the target and all administrators, append-only administration log | `admin-takeover-db` |
| Malicious images | header check, sharp `limitInputPixels`, Jimp only after the header check | `image-pixel-limit` |
| Workflow attacks (supply chain) | actions by SHA, zizmor, environments with approval only from `main` | zizmor, `.github/scripts/release-guard.js`, `tools/release-paths.test.js` (app) |
| Keys on the machine | data key outside `data/`, optionally as a Docker secret; secrets only as files | `data-key-location`, `compose-secrets` |
| Network log of the app | only in the debug build, without body, query part and token | `LogTest` |
