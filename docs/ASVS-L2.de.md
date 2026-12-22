# Selbstbewertung nach OWASP ASVS 4.0.3, Stufe 2

*Deutsch · [English](ASVS-L2.md)*

Gegenstand: die Web-App (Server, Oberfläche, Betrieb mit Compose und Caddy) und die API, die die
Android-App nutzt (`/api/v2`). Die App selbst bewertet [`Android-App/docs/SECURITY.md`](../Android-App/docs/SECURITY.de.md)
nach MASVS; wo sie zur API gehört (Anfragesignatur, Pinning), steht sie hier mit.

Stand 20.12.2026, eine **Selbstbewertung**, keine externe Prüfung. Status:
**erfüllt** · **teilweise** (Lücke benannt) · **n. a.** (nicht anwendbar, Grund genannt).
Tests heissen nach ihrer Datei unter `Web-App/test/**/<name>.test.js`; Kotlin-Tests nach ihrer Klasse.
Die Massnahmen im Einzelnen: [`docs/SICHERHEIT.md`](SICHERHEIT.md).

## Zusammenfassung

| Kapitel | Status | Offene Punkte |
|---|---|---|
| V1 Architektur | erfüllt | – |
| V2 Authentisierung | teilweise | 2.1.7: Passwortliste offline (10 000 Einträge), keine Abfrage geleakter Passwörter |
| V3 Sitzungen | teilweise | 3.3.2: Vorgabe 4 h Leerlauf / 7 Tage Höchstdauer statt 30 min / 12 h |
| V4 Zugriffskontrolle | erfüllt | – |
| V5 Eingaben, Ausgaben | erfüllt | – |
| V6 Kryptografie | teilweise | 6.4.1/6.4.2: Datenschlüssel ohne HSM/KMS auf demselben Rechner |
| V7 Fehler, Protokoll | erfüllt | – |
| V8 Datenschutz | erfüllt | – |
| V9 Kommunikation | teilweise | 9.2.2: Verbindung zu PostgreSQL im Docker-Netz ohne TLS |
| V10 Schadcode | erfüllt | – |
| V11 Geschäftslogik | erfüllt | – |
| V12 Dateien | erfüllt | – |
| V13 API | erfüllt | – |
| V14 Konfiguration | erfüllt | – |

## V1 Architektur, Entwurf, Bedrohungsmodell

| Anf. | Status | Beleg |
|---|---|---|
| 1.1.2 Bedrohungsmodell | erfüllt | [`SICHERHEIT.md`](SICHERHEIT.md) (Werte, Angreifer, Massnahmen, Restrisiken), [`security-flows.md`](security-flows.de.md) |
| 1.1.4 Entscheide dokumentiert | erfüllt | ADR in [`Web-App/docs/adr/`](../Web-App/docs/adr/), u. a. 0007 Zeilenschutz, 0011 Anfragesignatur |
| 1.2.1–1.2.3 Dienste mit geringsten Rechten, eigene Konten | erfüllt | getrennte DB-Rollen (`postgres/app-role.sh`), Start verweigert Superuser und `BYPASSRLS` (`startup/database.ts`) — `roles-separation-db`, `db-role-db`, `system-role-web-db`, `system-role-jobs-db` |
| 1.4.1 Zugriff serverseitig an einer Stelle | erfüllt | Vertrag je Route (`access` in `src/contract`), RLS in PostgreSQL — `rls-coverage-db`, `foreign-account-all-routes-db` |
| 1.5.1 Ein- und Ausgabe zentral | erfüllt | Zod-Vertrag vor jeder Route (`src/http/contractRouter.ts`), Markup nur über `setHtml()` (Biome `ui-markup.grit`) |
| 1.6.1 Schlüsselverwaltung beschrieben | erfüllt | [`Web-App/docs/ops/UPGRADE.md`](../Web-App/docs/ops/UPGRADE.de.md), Abschnitt Datenschlüssel; `SICHERHEIT.md` „Ruhende Daten“ |
| 1.8.1 Daten klassifiziert | erfüllt | `SICHERHEIT.md` „Werte“; App: Tabelle „geheim“ in `Android-App/INVARIANTEN.md` |
| 1.14.1 Trennung der Komponenten | erfüllt | Web- und Jobs-Prozess getrennt (ADR 0010), `app`, `jobs`, `migration` und Caddy ohne Root, jedes Dateisystem nur lesbar (`read_only`); nur die einmaligen Rechte-Dienste laufen als root — `compose-hardening` |

## V2 Authentisierung

| Anf. | Status | Beleg |
|---|---|---|
| 2.1.1 mindestens 12 Zeichen | erfüllt | `shared/password-rule.json` (`minChars: 12`), `src/account/credentials/passwordRule.ts` — `password-rule-db` |
| 2.1.2 bis 128 Zeichen und mehr | erfüllt | Obergrenze 1024 Zeichen (`PASSWORD_MAX_CHARS`) — `password-length` |
| 2.1.7 Abgleich mit geleakten Passwörtern | **teilweise** | rund 10 000 häufige Passwörter offline (`common-passwords.txt`); keine Abfrage einer Leak-Datenbank, weil der Server ohne Pflicht-Internetzugang laufen soll |
| 2.1.9 keine Zusammensetzungsregeln | erfüllt | nur Länge und Liste |
| 2.2.1 Schutz vor Durchprobieren | erfüllt | Sperre je Adresse und Name, Tagesgrenze, Caddy 120/min auf Anmeldepfaden — `login-lock-db`, `login-spraying-db`, `login-daily-limit-db`, `caddy-login-brake` |
| 2.2.3 Hinweis bei neuem Zugang | erfüllt | Hinweis-Mails (neuer Zugang, Passkey, Passwort, 2FA) — `sign-in-notices-db` |
| 2.4.1 Passwort-Hash | erfüllt | argon2id 64 MiB, t=3 (`ARGON2_COST`) — `password-argon2-db`, `admin-hash-rounds-db` |
| 2.5.1–2.5.4 Wiederherstellung | erfüllt | Einmal-Link mit Ablauf, ohne Hinweis auf Kontoexistenz — `reset-link-expires-db`, `forgot-password-db`, `login-password-oracle-db` |
| 2.5.6 Wiederherstellung ohne Geheimfragen | erfüllt | nur Link per Mail und Wiederherstellungscodes |
| 2.7 / 2.8 zweiter Faktor | erfüllt | TOTP ±1 Schritt, jeder Schritt einmal (`consumeStep`), Passkeys; Vorgabe für alle Konten `REQUIRE_SECOND_FACTOR=all` — `second-factor-db`, `admin-second-factor-db`, `passkeys-db` |
| 2.10.1–2.10.4 Dienstkonten | erfüllt | DB-Passwörter als Docker-Secrets (`*_FILE`), Start verweigert Beispielwerte — `start-bans` |

## V3 Sitzungen

| Anf. | Status | Beleg |
|---|---|---|
| 3.1.1 keine Sitzung in der URL | erfüllt | Cookie bzw. `Authorization`; Caddy schreibt keine Query ins Protokoll (`Caddyfile`, `log`) |
| 3.2.1 neue Sitzung bei Anmeldung | erfüllt | `req.session.regenerate` (`src/account/http/login.ts`) — `session-cookie-db` |
| 3.2.3 Speicherung | erfüllt | Sitzungs-ID nur als SHA-256 in der Datenbank — `session-id-hashed-db` |
| 3.3.1 Abmelden beendet serverseitig | erfüllt | `session_remove()`, Token-Widerruf — `auth-sessions-db`, `token-revocation-db` |
| 3.3.2 erneute Anmeldung nach Zeit | **teilweise** | Vorgabe `SESSION_IDLE_MINUTES=240`, `SESSION_MAX_HOURS=168` (`src/infra/config.ts`), einstellbar; App-Tokens leben länger, sind aber gerätegebunden und rotieren — `session-idle-db`, `session-max-duration`, `token-family-db` |
| 3.3.4 aktive Sitzungen sichtbar und beendbar | erfüllt | Sitzungs- und Geräteliste im Konto — `browser-sessions-db` |
| 3.4.1–3.4.5 Cookie-Attribute | erfüllt | `__Host-bim.sid`, `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/` (`src/http/sessionCookie.ts`) — `session-cookie-db` |
| 3.5.2 / 3.5.3 Tokens | erfüllt | App-Token rotiert, Familie wird bei Wiederverwendung widerrufen; Anfragen mit Keystore-Schlüssel signiert (ADR 0011) — `token-family-db`, `request-proof-db`, `RequestKeyBindingTest` |
| 3.7.1 Step-up vor heiklen Schritten | erfüllt | `requireStepUp()` (`src/account/http/stepUp.ts`) — `step-up-db`, `mass-deletion-step-up-db` |

## V4 Zugriffskontrolle

| Anf. | Status | Beleg |
|---|---|---|
| 4.1.1 / 4.1.3 serverseitig, geringste Rechte | erfüllt | RLS mit Kontonachweis (`prove_account`, ADR 0007) — `account-proof-db`, `rls-coverage-db` |
| 4.1.5 sicheres Scheitern | erfüllt | ohne Nachweis sieht eine Abfrage keine Zeile (Policy), nicht alle |
| 4.2.1 IDOR | erfüllt | jede Route gegen ein fremdes Konto — `idor-matrix-db`, `foreign-account-all-routes-db`, `entry-foreign-delete-db` |
| 4.2.2 CSRF | erfüllt | `onlyOwnOrigin` und `SameSite=Strict` (`src/http/origin.ts`) — `origin` |
| 4.3.1 Verwaltung mit zweitem Faktor | erfüllt | Pflicht für Verwalter, auch mit `admins` — `admin-second-factor-db` |
| 4.3.2 kein Verzeichnislisting | erfüllt | Dateien nur über Routen mit Prüfung (`routes/dataFiles.ts`) — `media-auth`, `files-inbound-lock-db` |

## V5 Eingaben, Ausgaben, Injection

| Anf. | Status | Beleg |
|---|---|---|
| 5.1.1 Parameterverschmutzung | erfüllt | wiederholter Abfrageparameter → 400 `input_invalid` (`checkInput()`) — `input-contract-db` |
| 5.1.2 Mass Assignment | erfüllt | `z.strictObject` im Vertrag; unbekannte Felder lehnt der Server ab — `input-contract-db` |
| 5.1.3 / 5.1.4 Positivlisten, Typen | erfüllt | Zod-Schemas je Route (`src/contract/*.ts`) |
| 5.2.1 / 5.3.3 Ausgabe im Browser | erfüllt | getaggte Vorlage `html`, Trusted Types, CSP ohne `unsafe-inline` (`startup/app.ts`) — `xss-views-browser`, `trusted-types-browser`, `frontend-escaping` |
| 5.2.6 SSRF | erfüllt | nur https, Host-Liste je Sprung (`src/infra/fetch.ts`, `foreignAddresses.ts`) — `redirects`, `fetch-helper` |
| 5.3.4 SQL | erfüllt | nur gebundene Parameter; SQL nur in Repositories (Biome `sql-in-repositories.grit`) |
| 5.3.8 Betriebssystembefehle | erfüllt | kein `exec` im Anfragepfad; DB-Rollen ohne `pg_execute_server_program` |
| 5.5.2 XML ohne externe Entitäten | erfüllt | eigener Leser ohne DTD (`src/wanted/wantedParser.ts`) — `wanted-xml-reader` |

## V6 Kryptografie

| Anf. | Status | Beleg |
|---|---|---|
| 6.1.1 / 6.1.2 sensible Daten verschlüsselt | erfüllt | TOTP-Geheimnisse, Gutscheinnummern und -PINs (`src/vouchers/repository/vouchers.ts`) und Gutschein-PDFs unter dem Datenschlüssel — `secrets-encrypted-db` |
| 6.2.1 / 6.2.5 bewährte Verfahren | erfüllt | AES-256-GCM mit Kontext je Zweck (`src/infra/secret.ts`) |
| 6.3.1 Zufall | erfüllt | `crypto.randomBytes` für Schlüssel, IV, Tokens |
| 6.4.1 / 6.4.2 Schlüsselverwaltung | **teilweise** | Datenschlüssel als Docker-Secret oder Datei in `keys/`, Schlüsselwechsel möglich — `secret-rotation`; kein HSM/KMS: Wer den Rechner übernimmt, hat den Schlüssel (Restrisiko in `SICHERHEIT.md`) |

## V7 Fehler und Protokoll

| Anf. | Status | Beleg |
|---|---|---|
| 7.1.1 / 7.1.2 keine Geheimnisse im Protokoll | erfüllt | Caddy entfernt `Authorization`, `Cookie`, `X-Request-Proof`, Query; Postgres mit `log_parameter_max_length=0` |
| 7.1.3 / 7.2.1 Sicherheitsereignisse | erfüllt | Anmeldeprotokoll, Verwaltungsprotokoll (`sys_admin_log_write`) — `login-log-db`, `admin-takeover-db` |
| 7.3.1 Protokollinjektion | erfüllt | Zeilenumbruch wird `⏎` (`src/infra/log.ts`) |
| 7.3.3 Protokoll geschützt | erfüllt | `admin_log` ohne UPDATE/DELETE für App-Rollen, Aufbewahrung ein Jahr (`admin_log_cleanup()`) |
| 7.4.1 generische Fehlermeldung | erfüllt | `internal_error` mit `request_id`, Text nur im Protokoll (`publicError()`) — `route-error-responses`, `error-log-texts` |

## V8 Datenschutz

| Anf. | Status | Beleg |
|---|---|---|
| 8.1.1 kein Zwischenspeichern | erfüllt | `Cache-Control: no-store` als Vorgabe (`startup/app.ts`) |
| 8.2.2 Browserspeicher | erfüllt | Sitzung nur im `HttpOnly`-Cookie; Browserspeicher nur über `core/storage.js` (Biome `ui-storage.grit`) |
| 8.3.1 sensible Daten nicht in der URL | erfüllt | Freigabe-Token im Fragment, App-Link mit versiegeltem `h=` statt Token (`Web-App/docs/sharing.md`, `Android-App/docs/APP-LINKS.md`) |
| 8.3.2 Export und Löschen | erfüllt | Datenexport, „Alle Daten löschen“, Konto löschen — `data-export-zip-db`, `account-delete-traces-db` |
| 8.3.4 Datenschutzerklärung | erfüllt | [`PRIVACY.md`](../PRIVACY.md) |

## V9 Kommunikation

| Anf. | Status | Beleg |
|---|---|---|
| 9.1.1 TLS für jede Verbindung von aussen | erfüllt | Caddy (ACME oder eigene CA), Port 80 nur Umleitung; HSTS — `hsts` |
| 9.1.2 / 9.1.3 aktuelle TLS-Fassungen | erfüllt | Caddy-Vorgabe (TLS 1.2 und 1.3) |
| 9.2.1 ausgehend nur geprüftes TLS | erfüllt | `src/infra/fetch.ts` nur https; App: Pinning der eigenen CA — `NetworkSecurityTest`, `CertificatePinTest` |
| 9.2.2 interne Verbindungen verschlüsselt | **teilweise** | App ↔ PostgreSQL im internen Docker-Netz ohne TLS; der Datenbankport ist nicht veröffentlicht (`compose.yaml`) |

## V10 Schadcode

| Anf. | Status | Beleg |
|---|---|---|
| 10.2.x Quelltextanalyse | erfüllt | CodeQL, Trivy, OSV-Scanner (`.github/workflows/security.yml`) |
| 10.3.1 / 10.3.2 Updates und Integrität | erfüllt | signierte Images (cosign, SLSA, SBOM, `scripts/ops/check-image.sh`), App nur über Google Play, Actions per SHA, zizmor |
| 10.3.3 Subdomain-Übernahme | n. a. | ein selbst betriebener Host, keine Subdomains des Projekts |

## V11 Geschäftslogik

| Anf. | Status | Beleg |
|---|---|---|
| 11.1.2 / 11.1.4 Grenzen gegen Missbrauch | erfüllt | Drosseln je Konto und Adresse, Kontingente für Fremd-APIs (`src/http/apiThrottle.ts`, `src/externalSources/apiQuota.ts`) — `rate-limit-shared-db` |
| 11.1.6 Nebenläufigkeit | erfüllt | `If-Match` mit Fassung, Idempotency-Key — `edit-precondition-db`, `idempotency-db` |

## V12 Dateien

| Anf. | Status | Beleg |
|---|---|---|
| 12.1.1 Grössengrenzen | erfüllt | `FORM_LIMITS`, je Art eigene Grenze (`src/http/fileUpload.ts`) — `upload-limits-db`, `form-limits-db` |
| 12.2.1 Dateityp aus dem Inhalt | erfüllt | Magische Bytes (PDF, PNG, JPEG) statt Endung — `upload-limits-db` |
| 12.3.1 Pfadmanipulation | erfüllt | Name vom Server, nie vom Client — `upload-path` |
| 12.4.1 Ablage ausserhalb des Webroots | erfüllt | `data/` nur über Routen mit Prüfung — `media-auth` |
| 12.5.2 Auslieferung ohne Ausführung | erfüllt | `Content-Security-Policy: sandbox; default-src 'none'` für Dateien und Bild-Proxy — `guest-image-proxy-db` |
| 12.6.1 SSRF über Dateiadressen | erfüllt | Bild-Proxy nur für Katalogadressen — `image-cache-source-db`, `image-proxy-cap` |

## V13 API

| Anf. | Status | Beleg |
|---|---|---|
| 13.1.1 gleiche Kodierung | erfüllt | JSON, ein Vertrag für Browser und App (ADR 0012, `docs/openapi-v2.json`) |
| 13.1.3 keine Geheimnisse in URLs | erfüllt | siehe 3.1.1, 8.3.1 |
| 13.2.1 nur erlaubte Methoden | erfüllt | nur im Vertrag genannte Methode und Pfad (`src/http/contractRouter.ts`); sonst 404 |
| 13.2.2 Schema-Prüfung | erfüllt | Zod vor jeder Route — `input-contract-db` |
| 13.2.3 CSRF bei Cookies | erfüllt | siehe 4.2.2 |
| 13.2.5 Content-Type | erfüllt | Rümpfe nur als `application/json` gelesen (`express.json`, `src/account/http/requestLimits.ts`), anderes ergibt einen leeren Rumpf und 400 |
| 13.2.6 Antwort-Header | erfüllt | `Content-Type` mit Zeichensatz, `nosniff` |
| 13.4.x GraphQL | n. a. | keine GraphQL-Schnittstelle |

## V14 Konfiguration

| Anf. | Status | Beleg |
|---|---|---|
| 14.1.1 wiederholbarer Bau | erfüllt | `npm ci`, Lockfiles, Gradle-Lockfiles; Images aus der CI |
| 14.2.1 / 14.2.2 aktuelle Abhängigkeiten | erfüllt | Dependabot, Trivy, `npm audit signatures` (`web-ci.yml`) |
| 14.2.3 SRI | n. a. | keine Inhalte von fremden Servern; alles aus `public/vendor` |
| 14.3.2 kein Debug im Betrieb | erfüllt | Startverbote (`startBans()`), Fassung nur für Verwalter — `start-bans`, `start-page-renderer-db` |
| 14.4.1–14.4.7 Sicherheitsheader | erfüllt | CSP, `nosniff`, `X-Frame-Options`, `Referrer-Policy`, HSTS (mit `HSTS_PRELOAD`), auch auf Caddys eigenen Antworten — `hsts`, `csp-report` |
| 14.5.1 / 14.5.3 Host und Origin | erfüllt | `onlyOwnHost` (421 `foreign_host`), kein CORS-Header — `origin`, `security-server-limits-db` |

## Was zu tun bliebe

1. **2.1.7:** optionale Abfrage einer Leak-Datenbank mit k-Anonymität (Hash-Präfix), abschaltbar
   für Server ohne Internet.
2. **3.3.2:** Vorgaben auf 30 min Leerlauf und 12 h Höchstdauer senken oder als Profil anbieten;
   heute eine bewusste Abwägung für ein Heimnetz.
3. **6.4:** Datenschlüssel optional aus einem externen Schlüsseldienst (z. B. Vault, Cloud-KMS).
4. **9.2.2:** TLS zu PostgreSQL für Installationen, die die Datenbank auf einem anderen Host betreiben.
