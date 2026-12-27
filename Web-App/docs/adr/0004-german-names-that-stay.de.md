# ADR 0004: Deutsche Namen, die bleiben

*Deutsch · [English](0004-german-names-that-stay.md)*

**Stand:** angenommen. **Bereich:** gespeicherte Werte und Leitungswerte älterer Gegenüber.

## Entscheid

Der Code ist englisch (docs/CONTRIBUTING-RULES.md, „Language“). Deutsch bleiben nur Werte, die gespeichert sind
oder von einem älteren Gegenüber gelesen werden; eine Umbenennung bräche dort etwas. Jede Stelle
im Code trägt dafür den Kommentar `German on purpose: <Grund>`; das ist eine Review-Regel, kein
Detektor ([checks.md](../checks.de.md)). Ausweichnamen für
umbenannte Einstellungen, Dateien und Dienste sind etwas anderes: Sie haben ein Enddatum
(`compat.json`, [UPGRADE.md](../ops/UPGRADE.de.md#ausweichnamen)).

## Die Werte

| Wert | Wo | Warum er bleibt |
|---|---|---|
| `X-Token-Rotation: faellig` | `markRotationDue()` | die veröffentlichte App vergleicht den Wert |
| `/anmeldung-freigeben`, `/email-nicht-ich`, `/uebernahme-abbrechen`, `/konto-sperren` | Mail-Links (`src/mail/mailer.ts`), `public/js/components/mail-link.js` | Links in schon versandten Mails |
| Drosselschlüssel (`login-tag\|…`, `login-adresse\|…`, `login-freigabe`, `login-freigabe-benutzt`, `konto-sperren-benutzt`, `passwort-bestaetigen…`, `faktor-bestaetigen…`, `faktor-anmeldung-konto`, `zweiter-faktor-code`, `freigabe-mail`, `profil-vergabe`, `sperr-hinweis`, `bestaetigung-erneut`, `email-vorschau`, `anleitung-neu` …) und HMAC-Kontexte (`anmeldename`, `anmeldeadresse`, `anmeldefreigabe`) | `src/account/credentials/loginLimiter.ts`, `loginCheck.ts`, `changeProfile.ts` | in `rate_limit_attempts` gespeichert (bis 30 Tage); ein neuer Kontext vergässe bekannte Adressen |
| `einrichtung_erledigt` | `global_settings` | gespeicherte Einstellung |
| `erfassung_zeitzone` | `global_settings`, `src/settings/settings.ts` | gespeicherte Einstellung; die SQL-Funktion aus Migration 0124 liest sie |
| `jobs_lebenszeichen`, `altbestand_v2` | `run_state`, `startup/jobsProcess.ts`, `startup/database.ts` | in `run_state` gespeichert |
| Herzschlagdatei `/tmp/brickinventory-jobs.lebt`, CSP-Pfad `/csp-bericht` | `startup/jobsProcess.ts`, `src/http/cspReport.ts` | Ausweichnamen neben `/tmp/brickinventory-jobs.alive` und `/csp-report`: eigene Compose-Dateien prüfen die alte Datei, offene Seiten melden an den alten Pfad; Stichtag in `docs/ops/UPGRADE.md#ausweichnamen` |
| `attestation_widerruf`, Auftragsarten `zweit`, `neu`, `csv`, `ergaenzen` | Auftragszustand, Auftragsdaten | in `jobs`/`run_state` gespeichert |
| AAD-Kontext `gutschein-pdf` | `src/vouchers/voucherFiles.ts` | Teil der Verschlüsselung gespeicherter Gutschein-PDFs |
| `zeit`, `ergebnis` in `run_state.imgqueue_last_run` | `src/images/imageDemandRun.ts`, `src/management/jobMonitor.ts` | in `run_state` gespeichert |
| Kacheltexte `label`, `sub` (`GET /api/v2/admin/jobs`) und `progress.text`, `progress.step` der Aufträge | `src/management/tiles.ts`, `jobMonitor.ts`, Aufträge mit Fortschritt | die veröffentlichte App (android-v2026.11.30) zeigt sie; im Vertrag veraltet, Clients lesen `sub_parts`/`parts` (Codes), fallen mit API-Version 3 |
| Kanal `token_widerrufen` | `src/account/deviceAuth/tokenCache.ts` | beim Update laufen alte und neue Prozesse nebeneinander |
| Sitzungsfelder `angemeldetAm`, `sitzungsVersion` | `establishSession()` | im Sitzungsspeicher |
| Dateinamen der Migrationen | `db/migrations/` | in der Migrationstabelle verbucht |
| Nachlaufschritte `geheimnisse`, `vorschauen`, `katalog`, `anleitungen`, `set_bilder`, `kaufpreise` (Feld `schritt`), Auftragsschlüssel `images:…:nur` | `src/management/startFollowUpRuns.ts`, `src/minifigs/service.ts` | in `jobs` gespeichert |
| `vorschauen_eingepasst`, `preis_job_stand` samt seinen Feldern (`lastRun`, `lastDuration` …) | `src/images/fitPreviews.ts`, `src/finances/priceRun.ts` | in `run_state` gespeichert; `GET /api/v2/admin/job-status` nennt die Felder auf der Leitung `snake_case` |
| Sperrgründe `konto`, `abstand`, `botschutz` der Guthabenabfrage | `src/vouchers/balanceThrottle.ts`, `routes/api/vouchers.ts` | die veröffentlichte App vergleicht `reason` |
| Signierter Text `BrickInventory-Schritt/1` | `src/devices/deviceChallenge.ts` | die App signiert genau diesen Text |
| Papierkorb-Arten `teil`, `figur` | `trash.type`, `src/inventory/repository/trash.ts` | gespeichert, und die veröffentlichte App vergleicht sie; Ablaufplan in [ADR 0005](0005-trash-kinds-english.de.md) |
| `isWarning` in Importergebnissen | `src/jobQueue/tracking/importJob.ts` | in den Ergebnissen abgeschlossener Importe gespeichert |
| `backup-recipients.txt`, Artefakt `apk-unsigniert` | `scripts/ops/backup.sh`, `.github/workflows/android.yml`, `android-signing.yml` | vom Betreiber angelegt bzw. von älteren Läufen erzeugt |

## Wann ein Wert fällt

Ein Leitungswert fällt, wenn `API_MIN_APP` die App-Fassung erreicht, die ihn nicht mehr braucht;
ein gespeicherter mit einer Migration, die ihn umschreibt, und einem Ausweichweg für Zeilen, die
ein älterer Prozess während des Updates noch schreibt. Beispiel: [ADR 0005](0005-trash-kinds-english.de.md).
