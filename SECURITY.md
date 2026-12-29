# Reporting security vulnerabilities

*[Deutsch](SECURITY.de.md) · English*

Please do **not** report a suspected vulnerability as a public issue; report it
confidentially via GitHub instead: in the repository under **Security → Report a vulnerability**
("Private vulnerability reporting").

Helpful details:

- the affected component (web app/server, Android app, operation with Docker/Caddy) and version
  or commit,
- steps to reproduce or a proof of concept,
- the impact as you assess it.

**Process:** receipt acknowledged within 7 days; assessment and plan within
30 days. The fix ships in the next release; afterwards we publish a
GitHub security advisory and credit you if you wish. Please give us time until the fix, but at most
90 days, before you publish details.

**Supported** are the current minor version and, for three months after its successor
appears, the previous minor version with security fixes (details in
[`SUPPORT.md`](SUPPORT.md)). Android app: the latest version in the Play Store; APKs attached to older
GitHub releases are no longer updated.

**In scope:** everything in this repository. **Out of scope:** vulnerabilities in third-party services
(Rebrickable, BrickLink, Brick Owl, Brickset, LEGO), attacks that require full access to the server or an
unlocked device, and findings of automated scanners without a demonstrated impact.

The threat model, the protective measures and the residual risks carried on purpose are in
[`docs/SECURITY-DESIGN.md`](docs/SECURITY-DESIGN.md); whatever is listed there as a residual risk is known. This includes
the exemption of known addresses from the per-address lock (the per-name lock and the daily limit still
apply), the missing revocation check of the Android app under a private certificate pin, and
that without the "strict lock" the app lock only covers the interface (the data keys then depend
on the device lock; on a fresh install with a screen lock the strict lock is on).
The flows of sign-in, pairing, signed requests and shares are shown in
[`docs/security-flows.md`](docs/security-flows.md).

<a id="personenbezogene-daten"></a>
## Personal data in the database

The web app encrypts these fields itself before they reach PostgreSQL (AES-256-GCM with
the data key `DATA_KEY`/`DATA_KEY_FILE`; context from purpose, account and row, so a value cannot
be copied into another row):

| Table | Field | Search/uniqueness |
|---|---|---|
| `users` | `email`, `new_email`, `email_revert_to` | HMAC of the normalised address (lower case, without whitespace) in `*_search`; unique via `users_email_search` |
| `users` | `first_name`, `last_name` | – |
| `shares` | `email`, `invitee_name`, `owner_name` (guest of a share) | – |
| `second_factor`, `vouchers`, `global_settings`, `idempotency` | TOTP secret, voucher number and PIN, mail password, stored responses | as before |

Sign-in, registration, password reset and change of address look up the account via the HMAC, never
via the plain text. The copies taken before migrations (`pre_migration_*`) are encrypted as well.
Values from before this are encrypted by the jobs service at every start; a restored
older backup is thus brought up to date at the next start.

**Deliberately in plain text:**

- `users.username` and `admin_log.target_name`: the sign-in name. It is searched, sorted
  and checked for uniqueness in SQL (household, administration, log), is freely chosen and may contain neither
  `@` nor spaces, so it is not an address. Whoever does not want to show a real name chooses
  a pseudonym.
- Names of storage locations, devices, passkeys and API accesses (`storage_locations.name`,
  `passkeys.name`, `api_tokens.label`, `sign_in_notices.label`): they describe things, not
  people, and are sorted or kept unique in SQL (`lower(name)`).
- Free-text notes, supplier or price notes do not exist in the schema; household invitations
  store only the hash of the link, no address.

**Limits:** the server holds the key; whoever has the running server, or key and database
together, reads everything. The HMAC reveals whether two accounts would have the same address, but not
the address itself. During a key rotation the app searches under both keys.

**Recommendation for operation:** additionally encrypt the volumes of database, `data/` and backups
(LUKS, encrypted volume of the hoster), and keep the data key outside `data/`
and separate from the backups ([UPGRADE.md](Web-App/docs/ops/UPGRADE.md#schluessel-ordner)).
