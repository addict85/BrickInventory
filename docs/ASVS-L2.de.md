# Selbstbewertung nach OWASP ASVS 4.0.3, Stufe 2

*Deutsch · [English](ASVS-L2.md)*

Gegenstand: die Web-App (Server, Oberfläche, Betrieb mit Compose und Caddy) und die API, die die
Android-App nutzt (`/api/v2`). Die App selbst bewertet [`Android-App/docs/SECURITY.md`](../Android-App/docs/SECURITY.de.md)
nach MASVS; wo sie zur API gehört (Anfragesignatur, Pinning), steht sie hier mit.

Stand 22.12.2026, eine **Selbstbewertung**, keine externe Prüfung.

**Regel für die Belege:** Jeder Punkt nennt einen Pfad, der ihn prüft, keine Beschreibung.

- **T**: ein Test, der Verhalten prüft (`Web-App/test/…`, Kotlin-Tests unter `Android-App/…/src/test`).
- **W**: eine Werkzeugregel, die die CI rot macht (Biome-Grit-Regel, dependency-cruiser, Workflow-Schritt).
- **D**: nur für die Dokumentationspflichten aus V1 (Bedrohungsmodell, Entscheide, Klassifizierung,
  Datenschutzerklärung). Dort ist das Dokument selbst der Gegenstand; es gibt keinen Test dafür.

Status: **erfüllt** · **teilweise** (Lücke benannt) · **offen** (Massnahme da, aber ohne Test oder Regel,
die sie hält) · **n. a.** (nicht anwendbar, Grund genannt). Die Massnahmen im Einzelnen:
[`docs/SECURITY-DESIGN.md`](SECURITY-DESIGN.md).

## Zusammenfassung

| Kapitel | Status | Offene oder teilweise Punkte |
|---|---|---|
| V1 Architektur | erfüllt | – |
| V2 Authentisierung | teilweise | 2.1.7: Passwortliste offline, keine Abfrage geleakter Passwörter |
| V3 Sitzungen | teilweise | 3.3.2: Vorgabe 4 h Leerlauf / 7 Tage Höchstdauer statt 30 min / 12 h |
| V4 Zugriffskontrolle | erfüllt | – |
| V5 Eingaben, Ausgaben | teilweise | 5.3.8: `child_process` im Anfragepfad ohne Werkzeugregel |
| V6 Kryptografie | teilweise | 6.3.1 ohne Regel gegen `Math.random`; 6.4.1/6.4.2 ohne HSM/KMS |
| V7 Fehler, Protokoll | erfüllt | – |
| V8 Datenschutz | erfüllt | – |
| V9 Kommunikation | teilweise | 9.1.2/9.1.3 ohne Test der TLS-Fassungen; 9.2.2 PostgreSQL im Docker-Netz ohne TLS |
| V10 Schadcode | erfüllt | – |
| V11 Geschäftslogik | erfüllt | – |
| V12 Dateien | erfüllt | – |
| V13 API | erfüllt | – |
| V14 Konfiguration | erfüllt | – |

Pfade ab der Wurzel des Repositorys; `t/` steht für `Web-App/test/`, `b/` für `Web-App/biome/`.

## V1 Architektur, Entwurf, Bedrohungsmodell

| Anf. | Status | Art | Beleg |
|---|---|---|---|
| 1.1.2 Bedrohungsmodell | erfüllt | D | `docs/SECURITY-DESIGN.md`, `docs/security-flows.md` |
| 1.1.4 Entscheide dokumentiert | erfüllt | D | `Web-App/docs/adr/` |
| 1.2.1–1.2.3 Dienste mit geringsten Rechten | erfüllt | T | `t/db/roles-separation-db.test.js`, `t/db/db-role-db.test.js`, `t/db/system-role-web-db.test.js`, `t/db/system-role-jobs-db.test.js` |
| 1.4.1 Zugriff serverseitig an einer Stelle | erfüllt | T | `t/db/rls-coverage-db.test.js`, `t/security/foreign-account-all-routes-db.test.js` |
| 1.5.1 Ein- und Ausgabe zentral | erfüllt | T, W | `t/contract/input-contract-db.test.js`; `b/ui-markup.grit`, `b/ui-raw-html.grit`, `b/thin-routes.grit` |
| 1.6.1 Schlüsselverwaltung beschrieben | erfüllt | D, T | `Web-App/docs/ops/UPGRADE.md#datenschluessel-secret`; `t/ops/compose-secrets.test.js`, `t/ops/secrets-set-up.test.js` |
| 1.8.1 Daten klassifiziert | erfüllt | D | `docs/SECURITY-DESIGN.md` „Assets“, `Android-App/INVARIANTEN.md` |
| 1.14.1 Trennung der Komponenten | erfüllt | T, W | `t/ops/compose-hardening.test.js`; `Web-App/.dependency-cruiser.cjs` (`npm run deps`) |

## V2 Authentisierung

| Anf. | Status | Art | Beleg |
|---|---|---|---|
| 2.1.1 mindestens 12 Zeichen | erfüllt | T | `t/login/password-rule-db.test.js` |
| 2.1.2 bis 128 Zeichen und mehr | erfüllt | T | `t/login/password-length.test.js` |
| 2.1.7 Abgleich mit geleakten Passwörtern | **teilweise** | T | `t/login/password-rule-db.test.js` (Liste von rund 10 000 häufigen Passwörtern, offline); keine Abfrage einer Leak-Datenbank, weil der Server ohne Pflicht-Internetzugang laufen soll |
| 2.1.9 keine Zusammensetzungsregeln | erfüllt | T, W | `t/login/password-rule-db.test.js`; `b/password-check.grit` (eine Prüfstelle) |
| 2.2.1 Schutz vor Durchprobieren | erfüllt | T | `t/login/login-lock-db.test.js`, `t/login/login-spraying-db.test.js`, `t/login/login-daily-limit-db.test.js`, `t/ops/caddy-login-brake.test.js` |
| 2.2.3 Hinweis bei neuem Zugang | erfüllt | T | `t/login/sign-in-notices-db.test.js` |
| 2.4.1 Passwort-Hash | erfüllt | T | `t/login/password-argon2-db.test.js`, `t/account/admin-hash-rounds-db.test.js` |
| 2.5.1–2.5.4 Wiederherstellung | erfüllt | T | `t/login/reset-link-expires-db.test.js`, `t/login/forgot-password-db.test.js`, `t/login/login-password-oracle-db.test.js` |
| 2.5.6 ohne Geheimfragen | erfüllt | T | `t/login/forgot-password-db.test.js` (nur Link), `t/login/second-factor-db.test.js` (Wiederherstellungscodes) |
| 2.7 / 2.8 zweiter Faktor | erfüllt | T | `t/login/second-factor-db.test.js`, `t/account/admin-second-factor-db.test.js`, `t/login/passkeys-db.test.js`; `REQUIRE_SECOND_FACTOR=admins` nur bestätigt: `t/ops/protection-off.test.js` |
| 2.10.1–2.10.4 Dienstkonten | erfüllt | T | `t/ops/compose-secrets.test.js`, `t/ops/start-bans.test.js` |

## V3 Sitzungen

| Anf. | Status | Art | Beleg |
|---|---|---|---|
| 3.1.1 keine Sitzung in der URL | erfüllt | T | `t/ops/caddy-access-log.test.js` (keine Query, keine Zugangsdaten im Protokoll), `t/session/session-cookie-db.test.js` |
| 3.2.1 neue Sitzung bei Anmeldung | erfüllt | T | `t/session/session-cookie-db.test.js` |
| 3.2.3 Speicherung | erfüllt | T | `t/session/session-id-hashed-db.test.js` |
| 3.3.1 Abmelden beendet serverseitig | erfüllt | T | `t/session/auth-sessions-db.test.js`, `t/session/token-revocation-db.test.js` |
| 3.3.2 erneute Anmeldung nach Zeit | **teilweise** | T | `t/session/session-idle-db.test.js`, `t/session/session-max-duration.test.js`, `t/session/token-family-db.test.js`; Vorgabe 240 min / 168 h, einstellbar |
| 3.3.4 aktive Sitzungen sichtbar und beendbar | erfüllt | T | `t/session/browser-sessions-db.test.js` |
| 3.4.1–3.4.5 Cookie-Attribute | erfüllt | T | `t/session/session-cookie-db.test.js`; `COOKIE_SECURE=0` nur bestätigt: `t/ops/protection-off.test.js` |
| 3.5.2 / 3.5.3 Tokens | erfüllt | T | `t/session/token-family-db.test.js`, `t/devices/request-proof-db.test.js`, `t/devices/request-proof-required-db.test.js`, `Android-App/core-data-remote/src/test/java/ch/brickinventoryapp/dataremote/RequestKeyBindingTest.kt` |
| 3.7.1 Step-up vor heiklen Schritten | erfüllt | T | `t/login/step-up-db.test.js`, `t/login/mass-deletion-step-up-db.test.js` (jedes endgültige Löschen, auch App) |

Gerätebindung: Ein App-Token ohne Anfrageschlüssel (App vor der Anfragesignatur, Gerät ohne Key
Attestation, im Browser angelegter Token) gilt bis `REQUEST_PROOF_REQUIRED_FROM` (Vorgabe: ab sofort),
danach nur noch in den zehn Minuten nach der Anmeldung — `t/devices/request-proof-required-db.test.js`.
`off` startet im Betrieb nur bestätigt — `t/ops/protection-off.test.js`.

## V4 Zugriffskontrolle

| Anf. | Status | Art | Beleg |
|---|---|---|---|
| 4.1.1 / 4.1.3 serverseitig, geringste Rechte | erfüllt | T | `t/account/account-proof-db.test.js`, `t/db/rls-coverage-db.test.js` |
| 4.1.5 sicheres Scheitern | erfüllt | T | `t/account/account-proof-db.test.js` (ohne Nachweis keine Zeile) |
| 4.2.1 IDOR | erfüllt | T | `t/security/idor-matrix-db.test.js` (jede Vertragsroute mit Pfadparameter), `t/security/foreign-account-all-routes-db.test.js`, `t/security/entry-foreign-delete-db.test.js`, `t/shares/share-end-other-process-db.test.js` |
| 4.2.2 CSRF | erfüllt | T | `t/security/origin.test.js` |
| 4.3.1 Verwaltung mit zweitem Faktor | erfüllt | T | `t/account/admin-second-factor-db.test.js` |
| 4.3.2 kein Verzeichnislisting | erfüllt | T | `t/security/media-auth.test.js`, `t/security/files-inbound-lock-db.test.js` |

## V5 Eingaben, Ausgaben, Injection

| Anf. | Status | Art | Beleg |
|---|---|---|---|
| 5.1.1 Parameterverschmutzung | erfüllt | T | `t/contract/input-contract-db.test.js` |
| 5.1.2 Mass Assignment | erfüllt | T | `t/contract/input-contract-db.test.js` |
| 5.1.3 / 5.1.4 Positivlisten, Typen | erfüllt | T | `t/contract/input-contract-db.test.js`, `t/security/parser-fuzz.test.js` |
| 5.2.1 / 5.3.3 Ausgabe im Browser | erfüllt | T, W | `t/security/xss-views-browser.test.js`, `t/security/trusted-types-browser.test.js`, `t/ui/frontend-escaping.test.js`; `b/ui-markup.grit`, `b/ui-raw-html.grit`, `b/ui-url-attributes.grit` |
| 5.2.6 SSRF | erfüllt | T, W | `t/clients/redirects.test.js`, `t/clients/fetch-helper.test.js`; `b/outbound-http.grit` |
| 5.3.4 SQL | erfüllt | W | `b/sql-in-repositories.grit` |
| 5.3.8 Betriebssystembefehle | **teilweise** | T | `t/db/db-role-db.test.js` (kein `pg_execute_server_program`); dass der Anfragepfad kein `child_process` nutzt, hält keine Regel |
| 5.5.2 XML ohne externe Entitäten | erfüllt | T | `t/wanted/wanted-xml-reader.test.js`, `t/security/parser-fuzz.test.js` |

## V6 Kryptografie

| Anf. | Status | Art | Beleg |
|---|---|---|---|
| 6.1.1 / 6.1.2 sensible Daten verschlüsselt | erfüllt | T | `t/security/secrets-encrypted-db.test.js` |
| 6.2.1 / 6.2.5 bewährte Verfahren | erfüllt | T | `t/security/secret-context-db.test.js`, `t/security/secret-tag-length.test.js` |
| 6.3.1 Zufall | **offen** | – | `crypto.randomBytes` für Schlüssel, IV und Tokens, aber keine Regel, die `Math.random` im Servercode verbietet |
| 6.4.1 / 6.4.2 Schlüsselverwaltung | **teilweise** | T | `t/security/secret-rotation.test.js`, `t/ops/compose-secrets.test.js` (Docker-Secret als Vorgabe), `t/ops/protection-off.test.js` (Schlüssel im Datenvolume nur bestätigt); kein HSM/KMS |

## V7 Fehler und Protokoll

| Anf. | Status | Art | Beleg |
|---|---|---|---|
| 7.1.1 / 7.1.2 keine Geheimnisse im Protokoll | erfüllt | T | `t/ops/caddy-access-log.test.js`, `t/ops/compose-hardening.test.js` (`log_parameter_max_length=0`) |
| 7.1.3 / 7.2.1 Sicherheitsereignisse | erfüllt | T | `t/login/login-log-db.test.js`, `t/account/admin-takeover-db.test.js` |
| 7.3.1 Protokollinjektion | erfüllt | T | `t/ops/error-log-texts.test.js` |
| 7.3.3 Protokoll geschützt | erfüllt | T | `t/db/db-role-db.test.js` (`admin_log` ohne UPDATE/DELETE) |
| 7.4.1 generische Fehlermeldung | erfüllt | T | `t/security/route-error-responses.test.js`, `t/ops/error-log-texts.test.js` |

## V8 Datenschutz

| Anf. | Status | Art | Beleg |
|---|---|---|---|
| 8.1.1 kein Zwischenspeichern | erfüllt | T | `t/security/headers-every-response-db.test.js` (`no-store` auf API und `/data`) |
| 8.2.2 Browserspeicher | erfüllt | W | `b/ui-storage.grit` |
| 8.3.1 sensible Daten nicht in der URL | erfüllt | T | `t/shares/shares-db.test.js` (Token im Fragment, GET verbraucht nichts), `Android-App/app/src/test/java/ch/brickinventoryapp/app/AppLinkNavigationTest.kt` |
| 8.3.2 Export und Löschen | erfüllt | T | `t/management/data-export-zip-db.test.js`, `t/account/account-delete-traces-db.test.js` |
| 8.3.4 Datenschutzerklärung | erfüllt | D | `PRIVACY.md` |

## V9 Kommunikation

| Anf. | Status | Art | Beleg |
|---|---|---|---|
| 9.1.1 TLS für jede Verbindung von aussen | erfüllt | T | `t/security/hsts.test.js`, `t/security/headers-every-response-db.test.js`, `t/ops/caddy-upstream.test.js` |
| 9.1.2 / 9.1.3 aktuelle TLS-Fassungen | **offen** | – | Caddys Vorgabe (TLS 1.2 und 1.3); kein Test, der die Fassungen festhält |
| 9.2.1 ausgehend nur geprüftes TLS | erfüllt | T | `t/clients/fetch-helper.test.js`, `Android-App/core-data/src/test/java/ch/brickinventoryapp/data/NetworkSecurityTest.kt`, `Android-App/core-security/src/test/java/ch/brickinventoryapp/security/CertificatePinTest.kt` |
| 9.2.2 interne Verbindungen verschlüsselt | **teilweise** | T | `t/ops/protection-off.test.js` (entfernte Datenbank ohne `verify-full` nur bestätigt); im Docker-Netz ohne TLS, der Port ist nicht veröffentlicht |

## V10 Schadcode

| Anf. | Status | Art | Beleg |
|---|---|---|---|
| 10.2.x Quelltextanalyse | erfüllt | W | `.github/workflows/security.yml` (CodeQL, Trivy, OSV-Scanner, zizmor), `.github/codeql/codeql-config.yml` |
| 10.3.1 / 10.3.2 Updates und Integrität | erfüllt | W | `.github/workflows/docker-publish.yml` (cosign, Provenienz, SBOM), `.github/scripts/release-guard.js`, `.github/scripts/npm-audit.sh` (rot ab `moderate`), App über Google Play und als bescheinigte freie Fassung (`.github/workflows/android-foss-attestation.yml`) |
| 10.3.3 Subdomain-Übernahme | n. a. | – | ein selbst betriebener Host, keine Subdomains des Projekts |

## V11 Geschäftslogik

| Anf. | Status | Art | Beleg |
|---|---|---|---|
| 11.1.2 / 11.1.4 Grenzen gegen Missbrauch | erfüllt | T | `t/security/rate-limit-shared-db.test.js`, `t/shares/guest-budget-db.test.js` |
| 11.1.6 Nebenläufigkeit | erfüllt | T | `t/security/edit-precondition-db.test.js`, `t/security/idempotency-db.test.js` |

## V12 Dateien

| Anf. | Status | Art | Beleg |
|---|---|---|---|
| 12.1.1 Grössengrenzen | erfüllt | T | `t/security/upload-limits-db.test.js`, `t/security/form-limits-db.test.js`, `t/vouchers/voucher-pdf-bomb-db.test.js` |
| 12.2.1 Dateityp aus dem Inhalt | erfüllt | T | `t/security/upload-limits-db.test.js` |
| 12.3.1 Pfadmanipulation | erfüllt | T | `t/security/upload-path.test.js` |
| 12.4.1 Ablage ausserhalb des Webroots | erfüllt | T | `t/security/media-auth.test.js` |
| 12.5.2 Auslieferung ohne Ausführung | erfüllt | T | `t/shares/guest-image-proxy-db.test.js`, `t/security/headers-every-response-db.test.js` |
| 12.6.1 SSRF über Dateiadressen | erfüllt | T | `t/images/image-cache-source-db.test.js`, `t/images/image-proxy-cap.test.js` |

## V13 API

| Anf. | Status | Art | Beleg |
|---|---|---|---|
| 13.1.1 gleiche Kodierung | erfüllt | W | `.github/workflows/web-ci.yml` (`npm run contract` und `git diff --exit-code`) |
| 13.1.3 keine Geheimnisse in URLs | erfüllt | T | wie 3.1.1 und 8.3.1 |
| 13.2.1 nur erlaubte Methoden | erfüllt | T | `t/contract/input-contract-db.test.js`, `t/security/headers-every-response-db.test.js` (unbekannte Route 404) |
| 13.2.2 Schema-Prüfung | erfüllt | T | `t/contract/input-contract-db.test.js` |
| 13.2.3 CSRF bei Cookies | erfüllt | T | `t/security/origin.test.js` |
| 13.2.5 Content-Type | erfüllt | T | `t/security/form-body-ignored-db.test.js` |
| 13.2.6 Antwort-Header | erfüllt | T | `t/security/headers-every-response-db.test.js` |
| 13.4.x GraphQL | n. a. | – | keine GraphQL-Schnittstelle |

## V14 Konfiguration

| Anf. | Status | Art | Beleg |
|---|---|---|---|
| 14.1.1 wiederholbarer Bau | erfüllt | W | `.github/workflows/web-ci.yml` (`npm ci` aus `package-lock.json`), `.github/workflows/docker-publish.yml` |
| 14.2.1 / 14.2.2 aktuelle Abhängigkeiten | erfüllt | W | `.github/scripts/npm-audit.sh`, `.github/workflows/security.yml` (Trivy, OSV-Scanner), `.github/workflows/image-updates.yml` |
| 14.2.3 SRI | n. a. | – | keine Inhalte von fremden Servern; alles aus `public/vendor` |
| 14.3.2 kein Debug im Betrieb | erfüllt | T, W | `t/ops/start-bans.test.js`, `t/ops/protection-off.test.js`, `t/management/start-page-renderer-db.test.js`; `b/server-bans.grit` |
| 14.4.1–14.4.7 Sicherheitsheader | erfüllt | T | `t/security/headers-every-response-db.test.js`, `t/security/hsts.test.js`, `t/security/csp-violations-browser.test.js`, `t/security/csp-report.test.js` |
| 14.5.1 / 14.5.3 Host und Origin | erfüllt | T | `t/security/origin.test.js`, `t/security/security-server-limits-db.test.js` |

## Was zu tun bliebe

1. **2.1.7:** optionale Abfrage einer Leak-Datenbank mit k-Anonymität (Hash-Präfix), abschaltbar
   für Server ohne Internet.
2. **3.3.2:** Vorgaben auf 30 min Leerlauf und 12 h Höchstdauer senken oder als Profil anbieten.
3. **5.3.8:** Biome-Regel, die `child_process` ausserhalb von `scripts/` und `jobs/` verbietet.
4. **6.3.1:** Biome-Regel gegen `Math.random` im Servercode.
5. **6.4:** Datenschlüssel optional aus einem externen Schlüsseldienst (z. B. Vault, Cloud-KMS).
6. **9.1.2/9.1.3:** Test mit einem echten Caddy, der TLS 1.1 abweist und 1.2/1.3 annimmt.
7. **9.2.2:** TLS zu PostgreSQL auch im Docker-Netz.
