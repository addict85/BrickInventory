# Einstieg für Prüfende

Diese Seite ist der kürzeste Weg durch das Repository für eine Code-, Architektur- oder
Sicherheitsprüfung. Jede Aussage hier verweist auf die Datei, die Zeile oder den Test, der sie
belegt; die ausführliche Fassung steht jeweils dort, wohin der Verweis führt. Zeilennummern
gelten für den Stand dieser Seite (17.12.2026); verschiebt sich eine Zeile, führt der genannte
Name (Funktion, Test) weiter.

## In fünf Minuten ausprobieren

```bash
cd Web-App
npm ci --ignore-scripts && npm rebuild esbuild
# PostgreSQL mit einem Benutzer, der Datenbanken anlegen darf, z. B.:
docker run -d --name bim-demo-pg -e POSTGRES_PASSWORD=demo -p 5432:5432 postgres:18-alpine
DEMO_DATABASE_URL=postgres://postgres:demo@127.0.0.1:5432/postgres npm run demo
```

[`Web-App/scripts/ops/demo.js`](../Web-App/scripts/ops/demo.js) legt die Datenbank
`brickinventory_demo` neu an, führt die Migrationen aus und startet den gebauten Server unter
`http://localhost:3000` mit drei Konten (Passwort jeweils `Demo-Passwort-2026`):

| Konto | Zweck |
|---|---|
| `demo` | 300 erfundene Sets mit Kaufpreis, Lagerort und einem Jahr Preisverlauf |
| `leer` | leere Zustände, erster Eindruck |
| `admin` | Verwalter mit zweitem Faktor; TOTP-Geheimnis und ein Wiederherstellungscode stehen auf der Konsole |

Mit `NODE_ENV=production` verweigert das Skript den Start; Ctrl+C löscht die Datenbank wieder
(`--keep` behält sie). Einzelheiten: [`Web-App/README.md`](../Web-App/README.md#demo-mit-beispieldaten).

## Architektur auf einen Blick

```mermaid
flowchart LR
  subgraph Clients
    B[Browser<br/>Vanilla-JS, CSP + Trusted Types]
    A[Android-App]
  end
  subgraph Host["Docker Compose (Web-App/compose.yaml)"]
    C[Caddy<br/>TLS, eigene CA oder ACME]
    W["app (ROLE=web)<br/>Express 5, /api/v2"]
    J["jobs (ROLE=jobs)<br/>Auftragstabelle, SKIP LOCKED"]
    M["migration<br/>einmal je Start"]
    P[("PostgreSQL 18<br/>Row-Level Security<br/>Rollen: app, jobs, system,<br/>system_web, migration")]
  end
  X[(Rebrickable, BrickLink,<br/>Brickset, LEGO, EZB)]
  B -- HTTPS --> C
  A -- "HTTPS, Pin der eigenen CA,<br/>signierte Anfragen" --> C
  C --> W
  W -- "Laufzeitrolle,<br/>Konto je Anfrage" --> P
  J -- Jobs-Rolle --> P
  M -- Migrationsrolle --> P
  J -- "fetch.ts, Host-Liste" --> X
  W -- "Bild-Proxy, Suche, Host-Liste" --> X

  subgraph Android["Android-App (Gradle-Module)"]
    direction TB
    app[app] --> feat["feature-*"] --> state["core-state"] --> dataapi[core-data-api]
    areas["core-data-account, -collection,<br/>-parts, -finances (Repositories)"] -.implementiert.-> dataapi
    sync["core-data-sync<br/>(Ausgang)"] & share["core-data-share<br/>(Freigaben)"] -.implementiert.-> dataapi
    areas & sync & share --> data[core-data]
    data -.implementiert.-> dataapi
    data --> net[core-network] & sec[core-security] & off["core-offline<br/>(Room + SQLCipher)"] & contract[core-contract]
  end

  subgraph Shared["shared/ (Vertrag und gemeinsame Werte)"]
    Z["Zod-Schemas<br/>Web-App/src/contract"] -- "npm run contract" --> O[docs/openapi-v2.json]
    O -- erzeugt --> contract
    AI[shared/app-interface.json] -- "prüft Server" --> Z
    T["design-tokens, password-rule,<br/>color-/category-words"] -- erzeugt --> Both[CSS / JS / Kotlin]
  end
```

- **Zwei Prozesse, eine Datenbank.** `app` beantwortet Anfragen, `jobs` arbeitet die Tabelle
  `jobs` ab; beide aus demselben Image, getrennt über `ROLE`
  ([`Web-App/compose.yaml`](../Web-App/compose.yaml), Abschnitt „Web- und Job-Prozess“ in
  [`Web-App/README.md`](../Web-App/README.md#web--und-job-prozess)).
- **Schichten im Server** und wo was hingehört:
  [`Web-App/docs/architecture.md`](../Web-App/docs/architecture.md); die Importregeln prüft
  dependency-cruiser (`npm run deps`, [`Web-App/.dependency-cruiser.cjs`](../Web-App/.dependency-cruiser.cjs)).
- **Android-Module** und ihre erlaubten Kanten:
  [`Android-App/docs/MODULES.md`](../Android-App/docs/MODULES.md), geprüft von
  `moduleEdgesCheck` ([`ModuleEdges.kt`](../Android-App/build-logic/convention/src/main/kotlin/ch/brickinventoryapp/buildlogic/edges/ModuleEdges.kt)).
  Regeln, die kein Werkzeug prüft: [`Android-App/INVARIANTEN.md`](../Android-App/INVARIANTEN.md).
- **Gemeinsamer Vertrag:** Was beide Apps gleich beantworten müssen und was daraus erzeugt wird:
  [`shared/README.md`](../shared/README.md).

## Die wichtigsten Sicherheitsentscheide

Das vollständige Bedrohungsmodell mit allen Massnahmen steht in
[`docs/SICHERHEIT.md`](SICHERHEIT.md), die App-Seite in
[`Android-App/docs/SECURITY.md`](../Android-App/docs/SECURITY.md).

| # | Entscheid | Code | Beweis (Test) |
|---|---|---|---|
| 1 | **Zeilenschutz in der Datenbank statt nur im Code:** jede Anfrage läuft im Kontext ihres Kontos, PostgreSQL-RLS filtert die Zeilen; ein Prozess, dessen Rolle RLS umgehen würde (Eigentümerin, `BYPASSRLS`, Superuser), startet im Betrieb nicht, ausser mit dem jeweiligen Schalter (`DB_ALLOW_SUPERUSER`, `DB_ALLOW_ROW_SECURITY_BYPASS`, `DB_ALLOW_WEB_ACCOUNT_ASSERT`). | [`accountContext.ts` `asWebRequest`](../Web-App/src/infra/accountContext.ts#L65), [`startup/database.ts` `warnAtRowSecurityBypass`](../Web-App/startup/database.ts#L42) | [`rls-coverage-db`](../Web-App/test/db/rls-coverage-db.test.js), [`idor-matrix-db`](../Web-App/test/security/idor-matrix-db.test.js), [`foreign-account-all-routes-db`](../Web-App/test/security/foreign-account-all-routes-db.test.js) |
| 2 | **Getrennte Datenbankrollen ohne Superuser:** Migration besitzt das Schema, Laufzeit- und Jobs-Rolle nur Zeilen (`NOBYPASSRLS`), nur die Systemrolle am Zeilenschutz vorbei. | [`postgres/app-role.sh`](../Web-App/postgres/app-role.sh#L314), [`warnAtSuperuser`](../Web-App/startup/database.ts#L27) | [`roles-separation-db`](../Web-App/test/db/roles-separation-db.test.js), [`db-role-db`](../Web-App/test/db/db-role-db.test.js) |
| 3 | **Passwörter mit argon2id** (64 MiB, t=3), alte bcrypt-Hashes werden beim Anmelden ersetzt. | [`passwordHash.ts`](../Web-App/src/account/credentials/passwordHash.ts#L9) | [`admin-hash-rounds-db`](../Web-App/test/account/admin-hash-rounds-db.test.js), [`login-time-equal-db`](../Web-App/test/login/login-time-equal-db.test.js) |
| 4 | **Zweiter Faktor:** TOTP-Geheimnis mit dem Datenschlüssel verschlüsselt, Wiederherstellungscodes nur als HMAC je Konto; Pflicht für Verwalter. | [`secondFactor.ts`](../Web-App/src/factors/secondFactor.ts#L96) (HMAC), [`#L131`](../Web-App/src/factors/secondFactor.ts#L131) (Verschlüsselung) | [`second-factor-db`](../Web-App/test/login/second-factor-db.test.js), [`secrets-encrypted-db`](../Web-App/test/security/secrets-encrypted-db.test.js), [`admin-second-factor-db`](../Web-App/test/account/admin-second-factor-db.test.js) |
| 5 | **Step-up für alles Dauerhafte:** E-Mail, Passwort, Faktor, Löschen und jeder neue Zugang (Token, QR, Passkey, Haushalt, Freigabe) verlangen einen frischen Beweis. | [`docs/SICHERHEIT.md`](SICHERHEIT.md#anmeldung-und-sitzung-2-3) | [`step-up-db`](../Web-App/test/login/step-up-db.test.js) |
| 6 | **Host- und Origin-Prüfung** gegen DNS-Rebinding und CSRF, zusätzlich zu `SameSite=Strict` und `__Host-`-Cookie. | [`origin.ts` `onlyOwnOrigin`](../Web-App/src/http/origin.ts#L29), [`onlyOwnHost`](../Web-App/src/http/origin.ts#L64) | [`origin`](../Web-App/test/security/origin.test.js) |
| 7 | **CSP ohne `unsafe-inline`, mit Trusted Types:** Markup nur über eine Policy, Bilder nur über den eigenen Proxy. | [`startup/app.ts`](../Web-App/startup/app.ts#L179) | [`trusted-types-browser`](../Web-App/test/security/trusted-types-browser.test.js), [`xss-views-browser`](../Web-App/test/security/xss-views-browser.test.js), [`csp-report`](../Web-App/test/security/csp-report.test.js) |
| 8 | **Ein Weg nach aussen (SSRF):** nur https, feste Host-Liste für Start und jede Umleitung, Byte- und Zeitgrenzen. | [`foreignAddresses.ts` `hostAllowed`](../Web-App/src/infra/foreignAddresses.ts#L34), [`fetch.ts`](../Web-App/src/infra/fetch.ts) | [`redirects`](../Web-App/test/clients/redirects.test.js), [`fetch-helper`](../Web-App/test/clients/fetch-helper.test.js) |
| 9 | **Startverbote im Betrieb:** Platzhalter- oder kurzes Sitzungsgeheimnis, Beispiel-DB-Passwort, fehlende `APP_BASE_URL`, Reset-Links im Log beenden den Start. | [`configChecks.ts` `startBans`](../Web-App/src/infra/configChecks.ts#L59), [`sessionSecretRule`](../Web-App/src/infra/configChecks.ts#L109) | [`start-bans`](../Web-App/test/ops/start-bans.test.js) |
| 10 | **App-Zugänge an das Gerät gebunden:** ein Keystore-Schlüssel mit Key Attestation signiert jede Anfrage eines gebundenen Zugangs, ein kopierter Token allein reicht dann nicht; ab `REQUEST_PROOF_REQUIRED_FROM` gilt das für jeden App-Zugang. | [`RequestKey.kt`](../Android-App/core-security/src/main/java/ch/brickinventoryapp/security/RequestKey.kt), [`RequestProof.kt`](../Android-App/core-network/src/main/java/ch/brickinventoryapp/network/util/RequestProof.kt) | [`request-proof-db`](../Web-App/test/devices/request-proof-db.test.js), [`RequestKeyBindingTest`](../Android-App/core-data/src/test/java/ch/brickinventoryapp/data/RequestKeyBindingTest.kt) |
| 11 | **Android nur über HTTPS, eigene CA nur für den eigenen Server:** kein Klartext, Vertrauen in die Wurzel über den Fingerabdruck aus dem QR-Code. | [`network_security_config.xml`](../Android-App/app/src/main/res/xml/network_security_config.xml), [`PinTrust.kt`](../Android-App/core-security/src/main/java/ch/brickinventoryapp/security/PinTrust.kt) | [`NetworkSecurityTest`](../Android-App/core-data/src/test/java/ch/brickinventoryapp/data/NetworkSecurityTest.kt), [`CertificatePinTest`](../Android-App/feature-login/src/test/java/ch/brickinventoryapp/login/CertificatePinTest.kt) |
| 12 | **Lieferkette:** Actions per SHA, zizmor, signierte Images (cosign, SLSA-Provenance, SBOM), Freigabe-Environments nur von `main`. | [`.github/zizmor.yml`](../.github/zizmor.yml), [`release-guard.js`](../.github/scripts/release-guard.js), [`check-image.sh`](../Web-App/scripts/check-image.sh) | [`release-paths.test.js`](../Android-App/tools/release-paths.test.js), Abschnitt [„Lieferkette“](SICHERHEIT.md#lieferkette-5) |

## Bewusst getragene Restrisiken

Alle stehen mit ihrer ausgleichenden Kontrolle in
[`docs/SICHERHEIT.md` → Bekannte Restrisiken](SICHERHEIT.md#bekannte-restrisiken) und in der
Tabelle [„Ausgleichende Kontrollen im Überblick“](SICHERHEIT.md#ausgleichende-kontrollen-im-überblick).
Die gewichtigsten:

- **Erbeutete Sitzung:** liest und ändert die Sammlung, solange sie lebt; Übernahme und
  Festsetzen verhindert der Step-up.
- **Step-up ohne zweiten Faktor ist das Passwort:** Phishing von Sitzung und Passwort zusammen
  besteht ihn; die Oberfläche empfiehlt deshalb TOTP oder Passkey.
- **Verwalter setzen jedes Konto zurück:** nur erkennbar (24-Stunden-Ankündigung, Mails,
  anfügbares Verwaltungsprotokoll), nicht verhinderbar.
- **Datenschlüssel auf demselben Rechner:** schützt Sicherungen von `data/`, nicht einen
  übernommenen Rechner.
- **Erste Kopplung des Wurzelzertifikats im Browser:** Abgleich des Fingerabdrucks von Hand; die
  App bekommt ihn über den QR-Code.
- **Gemeinsamer Set-Katalog:** verrät, dass jemand auf dem Server ein Set erfasst hat.

App-seitig getragene Entscheide: [`Android-App/INVARIANTEN.md` → Bewusst getragen](../Android-App/INVARIANTEN.md#bewusst-getragen).

## Alle Prüfungen ausführen

Dieselben Befehle wie in der CI ([`CLAUDE.md`](../CLAUDE.md#prüfen-vor-dem-push),
[`CONTRIBUTING.md`](../CONTRIBUTING.md)):

```bash
# Web-App (in Web-App/)
npm run lint && npm run format:check && npm run deps
npm run typecheck && npm run typecheck:frontend && npm run typecheck:tests
TEST_DATABASE_URL=postgres://tester:tester@127.0.0.1:5432/cattest REQUIRE_DB=1 npm test
# Chrome über CHROME_BIN; ohne Chrome nur ausdrücklich mit SKIP_BROWSER=1

# Android-App (in Android-App/)
./gradlew testDebugUnitTest detekt :app:lintRelease moduleEdgesCheck koverVerifyApp
```

`REQUIRE_DB=1` ist Pflicht: Ohne die Variable überspringen sich die Datenbank-Tests, und ein
grüner Lauf belegt nichts. Der Benutzer von `TEST_DATABASE_URL` braucht `CREATEDB`. Wie die
Suite aufgebaut ist und was jede Variable tut: Abschnitt „Tests“ in
[`Web-App/README.md`](../Web-App/README.md#tests); CI, Mutationstests und Abhängigkeiten der App:
[`Android-App/docs/CI.md`](../Android-App/docs/CI.md).

Was die Werkzeuge statt Tests prüfen (Biome mit `Web-App/biome/*.grit`, dependency-cruiser,
TypeScript strict, detekt, Android-Lint mit Warnungen als Fehler, `moduleEdgesCheck`, zizmor),
steht in [`CLAUDE.md`](../CLAUDE.md#tests). Jeder Test nennt im Kopf seine **Gegenprobe**: was
absichtlich kaputt gemacht wurde und welcher Teil dann rot war.
