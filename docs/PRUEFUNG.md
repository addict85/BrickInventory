# Leitfaden für Prüfende

*Deutsch · [English](REVIEW-GUIDE.md)*

Der kürzeste Weg durch das Repository für eine Prüfung von Architektur, Sicherheit, Bedienbarkeit
und Leistung. Jede Aussage nennt ihren Beleg: Datei und Zeile, Test oder Messwert. Zeilenangaben
gelten für den Stand vom 20.12.2026; verschiebt sich eine Zeile, führt der genannte Name weiter.

| Thema | Vertiefung |
|---|---|
| Bedrohungsmodell und alle Massnahmen | [`docs/SICHERHEIT.md`](SICHERHEIT.md), App-Seite [`Android-App/docs/SECURITY.md`](../Android-App/docs/SECURITY.de.md) |
| Abläufe (Anmeldung, Kopplung, Signatur, Freigabe) | [`docs/security-flows.md`](security-flows.de.md) |
| Selbstbewertung OWASP ASVS 4.0.3, Stufe 2 | [`docs/ASVS-L2.md`](ASVS-L2.de.md) |
| Usability-Test (Protokoll, SUS, Auswertung) | [`docs/USABILITY-TEST.md`](USABILITY-TEST.de.md) |
| Barrierefreiheit der App (TalkBack) | [`Android-App/docs/TALKBACK-CHECKLIST.md`](../Android-App/docs/TALKBACK-CHECKLIST.de.md) |

## Demo starten

```bash
cd Web-App
npm ci --ignore-scripts && npm rebuild esbuild && npm run build
docker run -d --name bim-demo-pg -e POSTGRES_PASSWORD=demo -p 5432:5432 postgres:18-alpine
DEMO_DATABASE_URL=postgres://postgres:demo@127.0.0.1:5432/postgres npm run demo
```

[`scripts/ops/demo.js`](../Web-App/scripts/ops/demo.js) legt `brickinventory_demo` neu an, führt
die Migrationen aus und startet `dist/server.js` unter `http://localhost:3000`. Passwort aller
Konten: `Demo-Passwort-2026`.

| Konto | Inhalt |
|---|---|
| `demo` | 300 erfundene Sets mit Kaufpreis, Lagerort und einem Jahr Preisverlauf |
| `leer` | leere Zustände |
| `admin` | Verwalter mit zweitem Faktor; TOTP-Geheimnis und ein Wiederherstellungscode stehen auf der Konsole |

`NODE_ENV=production` verweigert das Skript; Ctrl+C löscht die Datenbank (`--keep` behält sie).
Die Demo verlangt den zweiten Faktor nur vom Verwalter (`REQUIRE_SECOND_FACTOR=admins`, im Betrieb
gilt `all`).

## Architektur in Kürze

- **Web-App:** Node 26, Express 5, TypeScript strict, PostgreSQL 18. Ein Image, zwei Prozesse:
  `app` (`ROLE=web`, HTTP) und `jobs` (`ROLE=jobs`, Auftragstabelle mit `FOR UPDATE SKIP LOCKED`),
  davor Caddy für TLS ([`compose.yaml`](../Web-App/compose.yaml)). Schichten und Bereiche:
  [`Web-App/docs/architecture.md`](../Web-App/docs/architecture.de.md); die Importregeln prüft
  dependency-cruiser ([`.dependency-cruiser.cjs`](../Web-App/.dependency-cruiser.cjs)).
- **Vertrag zuerst:** Zod-Schemas in `Web-App/src/contract` erzeugen
  [`openapi-v2.json`](../Web-App/docs/openapi-v2.json), daraus die Kotlin-Typen der App
  (`npm run contract`; die CI bricht bei einer Abweichung ab). Gemeinsame Werte:
  [`shared/README.md`](../shared/README.de.md).
- **Android-App:** Kotlin, Compose, Hilt; 24 Gradle-Module (`app`, `core-*`, `feature-*`, `baselineprofile`) mit
  erlaubten Kanten, die `moduleEdgesCheck` prüft
  ([`Android-App/docs/MODULES.md`](../Android-App/docs/MODULES.de.md)). Offline-Ablage in Room mit
  SQLCipher, Änderungen über einen Ausgang ([`Android-App/docs/outbox.md`](../Android-App/docs/outbox.de.md)).
  Regeln, die kein Werkzeug prüft: [`Android-App/INVARIANTEN.md`](../Android-App/INVARIANTEN.md).

Architekturentscheide (ADR, [`Web-App/docs/adr/`](../Web-App/docs/adr/)):

| ADR | Entscheid |
|---|---|
| [0001](../Web-App/docs/adr/0001-frontend-stays-javascript.de.md) · [0009](../Web-App/docs/adr/0009-frontend-without-framework.de.md) | Oberfläche in JavaScript mit JSDoc-Typen, ohne Framework |
| [0002](../Web-App/docs/adr/0002-inventory-owns-stock-tables.de.md) | Der Bestand gehört einem Bereich |
| [0003](../Web-App/docs/adr/0003-two-pdf-libraries.de.md) | Zwei PDF-Bibliotheken |
| [0004](../Web-App/docs/adr/0004-german-names-that-stay.de.md) · [0005](../Web-App/docs/adr/0005-trash-kinds-english.de.md) · [0006](../Web-App/docs/adr/0006-wire-names-outside-the-rule.de.md) | Deutsche Werte, die gespeichert oder auf der Leitung bleiben |
| [0007](../Web-App/docs/adr/0007-row-security-with-account-proof.de.md) | Zeilenschutz mit Kontonachweis |
| [0008](../Web-App/docs/adr/0008-own-job-queue.de.md) | Eigene Auftragswarteschlange in PostgreSQL |
| [0010](../Web-App/docs/adr/0010-web-processes.de.md) | Getrennte Web- und Jobs-Prozesse |
| [0011](../Web-App/docs/adr/0011-request-signing.de.md) | Signierte Anfragen der App |
| [0012](../Web-App/docs/adr/0012-contract-first-api.de.md) | Vertrag zuerst |
| [0013](../Web-App/docs/adr/0013-conditional-sync-and-outbox.de.md) | Bedingte Listen (ETag) und gebündelter Ausgang |

## Sicherheitsentscheide mit Beleg

| # | Entscheid | Code | Beleg |
|---|---|---|---|
| 1 | **Zeilenschutz in PostgreSQL:** Jede Anfrage weist ihr Konto mit dem Klartext von Sitzung oder Token nach (`prove_account`); RLS filtert. Ein Prozess, dessen Rolle RLS umgeht, startet im Betrieb nicht. | [`asWebRequest`](../Web-App/src/infra/accountContext.ts#L66), [`warnAtRowSecurityBypass`](../Web-App/startup/database.ts#L40), [`checkAccountProof`](../Web-App/startup/database.ts#L56) | `rls-coverage-db`, `idor-matrix-db`, `foreign-account-all-routes-db`, `account-proof-db` |
| 2 | **Rollen ohne Superuser:** Migration besitzt das Schema; `brickinventory_app` und `brickinventory_jobs` sind `NOBYPASSRLS`; Arbeit über Konten läuft als `brickinventory_system_web` (nur `sys_*`-Funktionen, Migrationen 0220–0225) bzw. `brickinventory_system_jobs` (Policy `system_jobs` je Tabelle). Der Start prüft beide. | [`app-role.sql`](../Web-App/postgres/app-role.sql#L258), [`web_tables`](../Web-App/postgres/app-role.sql#L115), [`jobs_tables`](../Web-App/postgres/app-role.sql#L169), [`checkJobsSystemRole`](../Web-App/startup/database.ts#L81), [`checkWebSignInTables`](../Web-App/startup/database.ts#L98) | `roles-separation-db`, `db-role-db`, `system-role-web-db`, `system-role-jobs-db` |
| 3 | **Passwörter mit argon2id** (64 MiB, t=3, p=1); bcrypt-Hashes werden beim Anmelden ersetzt. | [`ARGON2_COST`](../Web-App/src/account/credentials/passwordHash.ts#L9) | `admin-hash-rounds-db`, `login-time-equal-db` |
| 4 | **Zweiter Faktor für alle Konten** (Vorgabe `REQUIRE_SECOND_FACTOR=all`); TOTP-Geheimnis mit dem Datenschlüssel verschlüsselt, Wiederherstellungscodes als HMAC je Konto. | [`factorDefault`](../Web-App/src/infra/config.ts#L258), [`hashCode`](../Web-App/src/factors/secondFactor.ts#L96), [`encrypt`](../Web-App/src/factors/secondFactor.ts#L131) | `second-factor-db`, `admin-second-factor-db`, `secrets-encrypted-db` |
| 5 | **Step-up für alles Dauerhafte:** E-Mail, Passwort, Faktor, Löschen und jeder neue Zugang (Token, QR, Passkey, Haushalt, Freigabe). | [`requireStepUp`](../Web-App/src/account/http/stepUp.ts#L15) | `step-up-db` |
| 6 | **Host- und Origin-Prüfung** gegen CSRF und DNS-Rebinding, zusätzlich `SameSite=Strict` und `__Host-`-Cookie. | [`onlyOwnOrigin`](../Web-App/src/http/origin.ts#L29), [`onlyOwnHost`](../Web-App/src/http/origin.ts#L64) | `origin` |
| 7 | **CSP ohne `unsafe-inline`, mit Trusted Types;** fremde Bilder nur über den eigenen Proxy. Caddy setzt auf eigene Antworten `default-src 'none'`. | [`startup/app.ts`](../Web-App/startup/app.ts#L168), [`Caddyfile`](../Web-App/Caddyfile) | `trusted-types-browser`, `xss-views-browser`, `csp-report`, `hsts` |
| 8 | **Ein Weg nach aussen (SSRF):** nur https, feste Host-Liste für Start und jede Umleitung, Byte- und Zeitgrenzen. | [`hostAllowed`](../Web-App/src/infra/foreignAddresses.ts#L32), [`fetchHttps`](../Web-App/src/infra/fetch.ts#L229) | `redirects`, `fetch-helper` |
| 9 | **Startverbote im Betrieb:** Platzhalter- oder kurzes Sitzungsgeheimnis, Beispiel-DB-Passwort, fehlende `APP_BASE_URL`; `HSTS_PRELOAD` nur mit Subdomains und einem Jahr. | [`startBans`](../Web-App/src/infra/configChecks.ts#L60), [`sessionSecretRule`](../Web-App/src/infra/configChecks.ts#L112), [`checkHstsPreload`](../Web-App/src/infra/config.ts#L261) | `start-bans`, `hsts` |
| 10 | **Bremse am Rand:** Caddy lässt je Client-Adresse 120 Anfragen pro Minute auf die offenen Anmeldepfade, Rumpf höchstens 16 KB; feinere Grenzen bleiben im Server. | [`Caddyfile`](../Web-App/Caddyfile#L49) | `caddy-login-brake` |
| 11 | **App-Zugänge gerätegebunden:** Ein Keystore-Schlüssel mit Key Attestation signiert jede Anfrage; ab `REQUEST_PROOF_REQUIRED_FROM` (Vorgabe 2027-02-01) gilt das für jeden App-Zugang. Im Browser angelegte Tokens enden nach `WEB_TOKEN_MAX_DAYS` (30 Tage). | [`REQUEST_PROOF_DEFAULT_DAY`](../Web-App/src/infra/configEnvironment.ts#L43), [`webTokenMaxDays`](../Web-App/src/infra/config.ts#L311), [`RequestKey.kt`](../Android-App/core-security/src/main/java/ch/brickinventoryapp/security/RequestKey.kt) | `request-proof-db`, [`RequestKeyBindingTest`](../Android-App/core-data-remote/src/test/java/ch/brickinventoryapp/dataremote/RequestKeyBindingTest.kt) |
| 12 | **Android nur über HTTPS;** eigene CA nur für den eigenen Server, Wurzel über den Fingerabdruck im QR-Code. | [`network_security_config.xml`](../Android-App/app/src/main/res/xml/network_security_config.xml), [`PinTrust.kt`](../Android-App/core-security/src/main/java/ch/brickinventoryapp/security/PinTrust.kt) | [`NetworkSecurityTest`](../Android-App/core-data/src/test/java/ch/brickinventoryapp/data/NetworkSecurityTest.kt), [`CertificatePinTest`](../Android-App/core-security/src/test/java/ch/brickinventoryapp/security/CertificatePinTest.kt) |
| 13 | **Daten auf dem Gerät:** strenge Sperre (Schlüssel nur nach Authentisierung) neu installiert mit Displaysperre an; Pins und Schalter unter einem Siegel, das nur entsperrt entsteht. | [`settleDefault`](../Android-App/core-security/src/main/java/ch/brickinventoryapp/security/StrictLock.kt#L96), [`TrustCipher.seal`](../Android-App/core-security/src/main/java/ch/brickinventoryapp/security/TrustCipher.kt#L62) | [`StrictLockTest`](../Android-App/core-security/src/test/java/ch/brickinventoryapp/security/StrictLockTest.kt), [`TrustSealTest`](../Android-App/core-data-remote/src/test/java/ch/brickinventoryapp/dataremote/TrustSealTest.kt), [`LogoutCleansEverythingTest`](../Android-App/core-data/src/test/java/ch/brickinventoryapp/data/LogoutCleansEverythingTest.kt) |
| 14 | **Lieferkette:** Actions per SHA, zizmor, signierte Images (cosign, SLSA-Provenance, SBOM), Freigaben nur von `main`. | [`.github/zizmor.yml`](../.github/zizmor.yml), [`release-guard.js`](../.github/scripts/release-guard.js), [`check-image.sh`](../Web-App/scripts/ops/check-image.sh) | [`release-paths.test.js`](../Android-App/tools/release-paths.test.js) |

## Leistung: Budgets und Messwerte

- **API-Latenz:** p95 bei 5000 Sets und 100 000 Teilen, CI-Job `perf-budget`: Galerie 500 ms,
  Galerie nach Wert 700 ms, GuV 1500 ms, Finanzübersicht 2000 ms, Export 5000 ms
  ([`latency-budget.json`](../Web-App/scripts/ops/latency-budget.json)). Gemessen am 19.12.2026:
  26 SQL-Anweisungen für Galerie Seite 1, 27 für die Setbewertung (vorher 78). Am 20.12.2026 lokal:
  GuV p95 rund 500 ms (vorher 2900), Finanzübersicht rund 500 ms (vorher 2900)
  ([`LOADTEST.md`](../Web-App/docs/ops/LOADTEST.de.md)).
- **Browser:** Lighthouse gegen die Demo (21 000 Teile), angemeldet, alle Hauptansichten: fünf
  Läufe je Seite, jede Kennzahl nach ihrem eigenen Median: Desktop LCP < 1,2 s, CLS < 0,02, TBT < 100 ms; Handy mit
  Drosselung LCP < 2,5 s, CLS < 0,1, TBT < 200 ms; Barrierefreiheit 100. Das Handy ist auf jedem
  CI-Runner gleich schnell (`benchmarkIndex` 650): Der CPU-Multiplikator folgt der Geschwindigkeit, die
  um jeden Lauf gemessen wird; ein Runner ausserhalb Index 1040 bis 5200 macht den Job rot
  ([`lighthouse-collect.js`](../.github/scripts/lighthouse-collect.js))
  ([`lighthouserc.json`](../Web-App/lighthouserc.json), [`lighthouserc.mobile.json`](../Web-App/lighthouserc.mobile.json)).
- **Last:** 50 gleichzeitige Nutzer, Listen p95 < 150 ms, keine Fehler, Event-Loop p99 < 50 ms auch
  während des Katalog-Imports (CI-Job `load-concurrent`, [`loadtest-budget.json`](../Web-App/scripts/ops/loadtest-budget.json)).
- **Server:** bedingte Listen mit starkem ETag und `304`
  ([`listTag`](../Web-App/src/http/conditionalList.ts#L6), `list-conditional-db`); gespeicherte
  Setbewertung (Migration 0212); höchstens 15 Verbindungen je Prozess
  ([`DEFAULT_POOL`](../Web-App/db/database.ts#L52)).
- **App:** Ausgang gebündelt, höchstens 50 Posten je Anfrage, Reihenfolge je Eintrag
  ([`OUTBOX_ROUTES`](../Web-App/routes/api/outbox.ts#L10), `outbox-batch-db`,
  [`OutboxBatchTest`](../Android-App/core-data-sync/src/test/java/ch/brickinventoryapp/datasync/OutboxBatchTest.kt));
  Makrobenchmarks mit 20 000 Teilen gegen die letzten Läufe, höchstens 15 % schlechter
  ([`benchmark-gate.json`](../Android-App/baselineprofile/benchmark-gate.json));
  warum ohne Paging 3: [`Android-App/docs/CI.md`](../Android-App/docs/CI.de.md).

## Bewusst getragene Restrisiken

Vollständig mit ausgleichender Kontrolle:
[`docs/SICHERHEIT.md` → Bekannte Restrisiken](SICHERHEIT.md#bekannte-restrisiken); App-seitig
[`INVARIANTEN.md` → Bewusst getragen](../Android-App/INVARIANTEN.md#bewusst-getragen).

- **Erbeutete Sitzung** liest und ändert die Sammlung, solange sie lebt; Dauerhaftes verlangt den Step-up.
- **Step-up ohne zweiten Faktor ist das Passwort**, wenn ein Betreiber `REQUIRE_SECOND_FACTOR=admins` setzt.
- **Verwalter setzen jedes Konto zurück:** erkennbar (Ankündigung, Mails, Protokoll), nicht verhinderbar.
- **Datenschlüssel auf demselben Rechner:** schützt Sicherungen, nicht einen übernommenen Host.
- **Code im Web-Prozess** kann über die `sys_*`-Funktionen Konto für Konto handeln, aber keine Liste aller Hashes ziehen.
- **Erste Kopplung der eigenen CA im Browser:** Fingerabdruck von Hand; die App bekommt ihn per QR-Code.
- **Ältere App-Fassungen:** Gast-Links mit Klartext-Token (`t=`) öffnen bis 2027-03-01, unsignierte Zugänge bis 2027-02-01.

## Alle Prüfungen ausführen

```bash
# Web-App (in Web-App/)
npm run lint && npm run format:check && npm run deps
npm run typecheck && npm run typecheck:frontend && npm run typecheck:tests
TEST_DATABASE_URL=postgres://tester:tester@127.0.0.1:5432/cattest REQUIRE_DB=1 \
  CHROME_BIN=/usr/bin/chromium npm test        # ohne Chrome nur mit SKIP_BROWSER=1
node scripts/test-run.js test/security          # ein Bereich einzeln

# Android-App (in Android-App/)
./gradlew testDebugUnitTest detekt :app:lintRelease moduleEdgesCheck koverVerifyApp
./gradlew :core-security:pitest :core-network:pitest :core-offline:pitest \
  :core-data-sync:pitest :core-auth:pitest :core-data:pitest :core-data-remote:pitest
```

`REQUIRE_DB=1` ist Pflicht: Ohne die Variable überspringen sich die Datenbanktests. Der Benutzer
von `TEST_DATABASE_URL` braucht `CREATEDB`. Was Werkzeuge statt Tests prüfen (Biome mit
`biome/*.grit`, dependency-cruiser, `scripts/checks/*`, detekt, Lint mit Warnungen als Fehler,
`moduleEdgesCheck`, zizmor): [`Web-App/docs/checks.md`](../Web-App/docs/checks.de.md),
[`Android-App/docs/CI.md`](../Android-App/docs/CI.de.md). Jeder Test nennt im Kopf seine
**Gegenprobe**: was absichtlich kaputt gemacht wurde und welcher Teil dann rot war.
