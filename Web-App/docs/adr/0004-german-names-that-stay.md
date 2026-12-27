# ADR 0004: German names that stay

*[Deutsch](0004-german-names-that-stay.de.md) · English*

**Status:** accepted. **Scope:** stored values and wire values of older counterparts.

## Decision

The code is English (docs/CONTRIBUTING-RULES.md, “Language”). Only values that are stored
or read by an older counterpart stay German; renaming them would break something there. Every such place
in the code carries the comment `German on purpose: <reason>`; this is a review rule, not a
detector ([checks.md](../checks.md)). Fallback names for
renamed settings, files and services are something else: they have an end date
(`compat.json`, [UPGRADE.md](../ops/UPGRADE.md#ausweichnamen)).

## The values

| Value | Where | Why it stays |
|---|---|---|
| `X-Token-Rotation: faellig` | `markRotationDue()` | the published app compares the value |
| `/anmeldung-freigeben`, `/email-nicht-ich`, `/uebernahme-abbrechen`, `/konto-sperren` | mail links (`src/mail/mailer.ts`), `public/js/components/mail-link.js` | links in mails already sent |
| Throttle keys (`login-tag\|…`, `login-adresse\|…`, `login-freigabe`, `login-freigabe-benutzt`, `konto-sperren-benutzt`, `passwort-bestaetigen…`, `faktor-bestaetigen…`, `faktor-anmeldung-konto`, `zweiter-faktor-code`, `freigabe-mail`, `profil-vergabe`, `sperr-hinweis`, `bestaetigung-erneut`, `email-vorschau`, `anleitung-neu` …) and HMAC contexts (`anmeldename`, `anmeldeadresse`, `anmeldefreigabe`) | `src/account/credentials/loginLimiter.ts`, `loginCheck.ts`, `changeProfile.ts` | stored in `rate_limit_attempts` (up to 30 days); a new context would forget known addresses |
| `einrichtung_erledigt` | `global_settings` | stored setting |
| `erfassung_zeitzone` | `global_settings`, `src/settings/settings.ts` | stored setting; the SQL function from migration 0124 reads it |
| `jobs_lebenszeichen`, `altbestand_v2` | `run_state`, `startup/jobsProcess.ts`, `startup/database.ts` | stored in `run_state` |
| Heartbeat file `/tmp/brickinventory-jobs.lebt`, CSP path `/csp-bericht` | `startup/jobsProcess.ts`, `src/http/cspReport.ts` | fallback names next to `/tmp/brickinventory-jobs.alive` and `/csp-report`: own Compose files check the old file, open pages report to the old path; deadline in `docs/ops/UPGRADE.md#ausweichnamen` |
| `attestation_widerruf`, job kinds `zweit`, `neu`, `csv`, `ergaenzen` | job state, job data | stored in `jobs`/`run_state` |
| AAD context `gutschein-pdf` | `src/vouchers/voucherFiles.ts` | part of the encryption of stored voucher PDFs |
| `zeit`, `ergebnis` in `run_state.imgqueue_last_run` | `src/images/imageDemandRun.ts`, `src/management/jobMonitor.ts` | stored in `run_state` |
| Tile texts `label`, `sub` (`GET /api/v2/admin/jobs`) and `progress.text`, `progress.step` of the jobs | `src/management/tiles.ts`, `jobMonitor.ts`, jobs with progress | the published app (android-v2026.11.30) shows them; deprecated in the contract, clients read `sub_parts`/`parts` (codes), dropped with API version 3 |
| Channel `token_widerrufen` | `src/account/deviceAuth/tokenCache.ts` | during an update old and new processes run side by side |
| Session fields `angemeldetAm`, `sitzungsVersion` | `establishSession()` | in the session store |
| File names of the migrations | `db/migrations/` | recorded in the migration table |
| Follow-up steps `geheimnisse`, `vorschauen`, `katalog`, `anleitungen`, `set_bilder`, `kaufpreise` (field `schritt`), job key `images:…:nur` | `src/management/startFollowUpRuns.ts`, `src/minifigs/service.ts` | stored in `jobs` |
| `vorschauen_eingepasst`, `preis_job_stand` with its fields (`lastRun`, `lastDuration` …) | `src/images/fitPreviews.ts`, `src/finances/priceRun.ts` | stored in `run_state`; `GET /api/v2/admin/job-status` names the fields `snake_case` on the wire |
| Lock reasons `konto`, `abstand`, `botschutz` of the balance lookup | `src/vouchers/balanceThrottle.ts`, `routes/api/vouchers.ts` | the published app compares `reason` |
| Signed text `BrickInventory-Schritt/1` | `src/devices/deviceChallenge.ts` | the app signs exactly this text |
| Trash kinds `teil`, `figur` | `trash.type`, `src/inventory/repository/trash.ts` | stored, and the published app compares them; schedule in [ADR 0005](0005-trash-kinds-english.md) |
| `isWarning` in import results | `src/jobQueue/tracking/importJob.ts` | stored in the results of finished imports |
| `backup-recipients.txt`, artefact `apk-unsigniert` | `scripts/ops/backup.sh`, `.github/workflows/android.yml`, `android-signing.yml` | created by the operator or produced by older runs |

## When a value goes

A wire value goes when `API_MIN_APP` reaches the app version that no longer needs it;
a stored one with a migration that rewrites it and a fallback for rows that
an older process still writes during the update. Example: [ADR 0005](0005-trash-kinds-english.md).
