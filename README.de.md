<div align="center">

<img src="docs/screenshots/android-icon.png" width="88" alt="BrickInventory Manager">

# BrickInventory Manager

*Deutsch · [English](README.md)*

**Selbstgehostete Verwaltung für Klemmbaustein-Sammlungen** — Web-Oberfläche,
Android-App und ein gemeinsamer Server.

Sets erfassen, Teile und Minifiguren im Blick behalten, Marktwerte über
BrickLink verfolgen, Anleitungen automatisch von Brickset holen.

[![Android-App](https://github.com/addict85/BrickInventory/actions/workflows/android.yml/badge.svg)](https://github.com/addict85/BrickInventory/actions/workflows/android.yml)
[![Web-App](https://github.com/addict85/BrickInventory/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/addict85/BrickInventory/actions/workflows/docker-publish.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/addict85/BrickInventory/badge)](https://scorecard.dev/viewer/?uri=github.com/addict85/BrickInventory)

</div>

Oberfläche und E-Mails gibt es auf Deutsch, Englisch, Französisch und Italienisch.

**Mit KI gemacht:** Den grössten Teil von Code und Doku schreibt ein KI-Agent im Auftrag des Maintainers.
Automatische Tests und Scans prüfen jede Änderung; jede Zeile gelesen hat niemand
([was geprüft wird und was nicht](GOVERNANCE.md#ai-generated-code), englisch).

---

## Die Oberfläche

<img src="docs/screenshots/01-sammlung.png" alt="Die Sammlung: Sets als Kacheln mit Bild, Zustand, Kaufdatum und Marktpreis">

*Die Sammlung: Sets als Kacheln mit Bild, Zustand, Kaufdatum, Marktpreis und Gewinn / Verlust;
über den Umschalter oben rechts auch Teile und Minifiguren. Suchen, nach Thema,
Konto und Lagerort filtern, sortieren; anlegen einzeln oder über «Importieren»
(CSV, BrickLink-XML).*

<table>
<tr>
<td width="50%"><img src="docs/screenshots/04-finanzen.png" alt="Finanzen: Marktwert, Gewinn / Verlust und Verlauf der Sammlung mit Tabelle"></td>
<td width="50%"><img src="docs/screenshots/05-set-detail.png" alt="Set-Detail mit Kaufpreis, Marktpreis, Preisalarm und Lagerort"></td>
</tr>
<tr>
<td><b>Finanzen</b> — Marktwert über Preise von BrickLink oder Brick Owl, Gewinn oder Verlust,
Verlauf nach Woche, Monat, Jahr; Kaufpreis gegen Marktwert je Set, Teil und
Minifigur.</td>
<td><b>Set-Detail</b> — Anzahl, Lagerort, Kaufpreise je Erfassung,
Marktpreis mit Verlauf, Preisalarm und die Anleitungen.</td>
</tr>
<tr>
<td><img src="docs/screenshots/02-teile.png" alt="Teile nach Farbe gruppiert, mit Zustand und Marktpreis"></td>
<td><img src="docs/screenshots/03-minifiguren.png" alt="Minifiguren, manuell erfasst und aus Sets"></td>
</tr>
<tr>
<td><b>Teile</b> — einzeln erfasst oder aus Sets übernommen, mit Farbe,
Zustand, Marktpreis und Lagerort.</td>
<td><b>Minifiguren</b> — manuell erfasst oder aus den Sets der Sammlung
abgeleitet.</td>
</tr>
</table>

> Alle Bilder zeigen ein Demo-Konto mit erfundenen Sets, gezeichneten Bildern und erfundenen Beträgen.
> Das Set-Detail (05) erzeugt `npm run screenshots`; 01–04 sind von Hand aufgenommen. Die Bilder der App
> (`docs/screenshots/android/`, hell, dunkel und 200 % Schrift) erzeugt
> `DocsPhotoTest` mit `-Pdocsphotos=true`.

---

## Was drin ist

| | |
| --- | --- |
| **Sammlung** | Sets, Teile und Minifiguren — einzeln, per CSV, per BrickLink-XML oder per Barcode in der App; Lagerorte, Zustand Neu/Gebraucht, mehrere Erfassungen mit eigenem Kaufpreis |
| **Finanzen** | Portfolio-Wert über Preise von BrickLink oder Brick Owl, Kaufpreis gegen Marktwert, Verlauf, Preisalarme, Gutscheine |
| **Merkliste** | gesuchte Sets und Teile, Import der BrickLink-Wanted-Liste |
| **Katalog** | Set-Suche über Rebrickable, mit Jahres-Regler |
| **Bauliste** | alle Teile eines Sets, Abgleich mit dem eigenen Bestand, PDF-Export (unter «Mehr»); aus der Detailseite eines Sets geöffnet merkt sie sich, was diesem Set fehlt, und erzeugt daraus die BrickLink-Wanted-Liste |
| **Anleitungen** | automatisch geholt (Brickset und weitere Quellen), eigene PDFs und Bilder hochladbar |
| **Haushalt** | Konten verknüpfen: Ein Elternkonto sieht und bearbeitet die Sammlungen seiner direkt verknüpften Kinder; ein Kind kann mehrere Elternkonten haben (z. B. beide Eltern) |
| **Papierkorb** | Gelöschtes bleibt 30 Tage wiederherstellbar |
| **Sicherheit** | zweiter Faktor (TOTP) mit Wiederherstellungscodes, Anmeldesperre je Konto mit wachsender Wartezeit, Sitzungen mit fester Höchstdauer, App-Tokens mit Ablauf; Verwalteraktionen an fremden Konten nur mit eigenem Passwort und im Protokoll |
| **Einrichtung** | Assistent beim ersten Start; Verwaltung mit Monitoring der Hintergrundläufe und Protokoll |
| **Aussehen** | fünf Designs, hell und dunkel, für Telefon und Desktop |
| **Mehrsprachig** | Deutsch, Englisch, Französisch und Italienisch (Web-App, Android-App und Mails), Währung frei wählbar |

---

## Ausprobieren (Try it)

Eine Demo mit Beispieldaten, nur auf dem eigenen Rechner, mit einem Befehl. Keine eigene
Zertifizierungsstelle, kein cosign, keine Geheimnisse:

```bash
git clone --depth 1 https://github.com/addict85/BrickInventory.git   # die ganze Geschichte hat über 500 MB
cd BrickInventory/Web-App
docker compose -f compose.demo.yaml up
```

Nach dem ersten Bau (einige Minuten) steht sie unter <http://localhost:3000>; Konten und
Passwörter (`demo`, `leer`, `admin` mit TOTP) stehen am Ende des Protokolls. `Ctrl+C` beendet
sie, die Daten sind danach weg.

> **Nur zum Ansehen.** Die Demo läuft ohne TLS und im Entwicklungsmodus (Sitzungscookie ohne
> `Secure`, festes Datenbankpasswort, bekannte Demo-Passwörter) und hört nur auf `127.0.0.1`.
> Für einen echten Betrieb gilt der Schnellstart unten mit `compose.yaml`.

---

## Schnellstart

Der einfachste Weg ist Docker mit Compose. PostgreSQL und Caddy (HTTPS) kommen
mit; die App selbst veröffentlicht keinen Port. Systemanforderungen (RAM, Disk, CPU,
Plattformen): [`Web-App/docs/ops/REQUIREMENTS.md`](Web-App/docs/ops/REQUIREMENTS.md).
Alles im Ordner `Web-App/`:

```bash
# die neuste Nummer unter https://github.com/addict85/BrickInventory/releases (v…, nicht android-v…)
git clone --depth 1 --branch v2.2.0 https://github.com/addict85/BrickInventory.git
cd BrickInventory/Web-App
cp .env.example .env
echo BRICK_HOST=nas.example.lan >> .env   # Name oder IP-Adresse des Servers
echo UPSTREAM_PROXY=none >> .env   # oder die Adresse eines Proxys davor (README, „Proxy vor Caddy“)
sh scripts/ops/setup-secrets.sh      # Sitzungsgeheimnis und DB-Passwörter nach ./secrets/
sudo sh scripts/ops/setup-ca.sh          # eigene CA, die nur für BRICK_HOST gilt
sh scripts/ops/check-image.sh               # Signatur prüfen, Image als Digest in .env, pull
docker compose up -d
docker compose logs migration | grep "First administrator account"   # nennt die Datei mit dem Startpasswort
```

→ `https://<BRICK_HOST>` (Port 80 leitet um). Das Wurzelzertifikat der eigenen
CA liegt unter `https://<BRICK_HOST>/ca.crt` (die Warnung einmal bestätigen); vor dem Installieren auf einem
Gerät den Fingerabdruck vergleichen, den `scripts/ops/setup-ca.sh` ausgibt.

- **API-Schlüssel, gleich nach der ersten Anmeldung:** Ohne sie bleiben Katalog, Setnamen, Bilder und
  Marktpreise leer. Der Assistent fragt danach: **Rebrickable** (nötig: Katalog,
  Sets, Teile, Bilder), **BrickLink** oder **Brick Owl** (Marktpreise) und **Brickset** (Anleitungen, Barcodes). Wo es sie gibt:
  [`Web-App/README.de.md`](Web-App/README.de.md#api-keys-einrichten).
- **Öffentlicher Name statt eigener CA:** `BRICK_TLS=acme` (und optional
  `ACME_EMAIL`) in `.env`; `scripts/ops/setup-ca.sh` entfällt, das Zertifikat
  kommt von Let's Encrypt.
- **Geheimnisse** stehen nicht in `.env`, sondern als Dateien in
  `./secrets/` und gehen als Docker-Secrets in die Container.
- **Das Image** zieht compose nur als Digest aus `BRICK_IMAGE`; das trägt
  `scripts/ops/check-image.sh` nach bestandener Signaturprüfung ein (mit
  cosign, falls installiert, sonst mit dessen Container-Image).
- **Selbst bauen** statt ziehen: `BRICK_IMAGE=brickinventory:lokal`,
  `CADDY_IMAGE=brickinventory-caddy:lokal` und `POSTGRES_IMAGE=brickinventory-postgres:lokal` in `.env`,
  dann `docker compose up -d --build`.
- **Update:** Die Dateien des Repositorys und die Images gehören zusammen, darum beides holen. Zuerst
  [`UPGRADE.md`](Web-App/docs/ops/UPGRADE.de.md) lesen, dann in `Web-App/`:

  ```bash
  git fetch --depth 1 origin tag vX.Y.Z && git checkout vX.Y.Z   # die neuste Fassung
  sh scripts/ops/check-image.sh && docker compose up -d
  ```
- **Wieder entfernen:** [`Web-App/docs/ops/UNINSTALL.de.md`](Web-App/docs/ops/UNINSTALL.de.md).

Das Startpasswort des Kontos `admin` steht in `keys/start-password/admin.txt` (nur für den
Dienst lesbar, ausserhalb der Sicherung von `data/`; das Protokoll des ersten Starts nennt die Datei) und muss bei der ersten
Anmeldung geändert werden; danach verschwindet die Datei. Einzelheiten, Sicherung und
alle Variablen: [`Web-App/README.md`](Web-App/README.de.md).

### Auf dem Raspberry Pi

Das Image wird als Multi-Arch-Manifest veröffentlicht, `docker` wählt die
passende Architektur selbst:

| Plattform | deckt ab |
| --- | --- |
| `linux/amd64` | PC, Server, NAS, jede x86-Cloud |
| `linux/arm64` | Raspberry Pi 3/4/5 und Zero 2 W (**64-Bit-System**), Apple Silicon, ARM-Server |

`docker` holt die passende Fassung. 32-Bit (`armv7`) wird nicht
unterstützt: Für Alpine (musl) auf armv7 gibt es kein `sharp`, die
Bildverarbeitung fiele still auf den langsamen Rückfall zurück.

Jedes veröffentlichte Image ist mit [cosign](https://docs.sigstore.dev/)
signiert (keyless, aus dem Workflow `docker-publish.yml` auf `main`).
`scripts/ops/check-image.sh` prüft das vor jeder Übernahme; von Hand:

```bash
cosign verify addict85/brickinventory:latest \
  --certificate-identity https://github.com/addict85/BrickInventory/.github/workflows/docker-publish.yml@refs/heads/main \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

Dasselbe gilt für das Caddy-Image `addict85/brickinventory-caddy` (gleiche
Identität, gleicher Aussteller).

Dazu tragen die Images eine Herkunftsbescheinigung (SLSA-Provenance: welcher
Workflow, welcher Commit) und eine Stückliste (SBOM; npm-Pakete als CycloneDX,
dazu die Pakete des Basis-Images; für Caddy liest Trivy die Stückliste aus dem
Image). Prüfen mit der GitHub-CLI (für Caddy `brickinventory-caddy`):

```bash
gh attestation verify oci://docker.io/addict85/brickinventory:latest -R addict85/BrickInventory
gh attestation verify oci://docker.io/addict85/brickinventory:latest -R addict85/BrickInventory \
  --predicate-type https://cyclonedx.org/bom
```

---

## Die Android-App

<img src="docs/screenshots/android-icon.png" width="64" align="left" alt="App-Symbol">

Kotlin und Jetpack Compose, `minSdk 30` (Android 11), `compileSdk`/`targetSdk` 37.
Spricht ausschliesslich über `/api/v2/` mit Bearer-Token — die
Geräteverwaltung (Browser und Apps) liegt in der Weboberfläche unter *Konto & Einstellungen → Geräte*.
Anmeldung wahlweise über den QR-Code unter *Mehr → Android-App*.

<br clear="left">

Barcode- und Texterkennung für das Erfassen unterwegs, Sammlung, Teileliste,
Merkliste, Katalog, Finanzen, Anleitungen als PDF und die Verwaltung des
zweiten Faktors.

**Verbindung zum Server:** Am besten über HTTPS. Ein selbst ausgestelltes
Zertifikat geht, sobald die eigene Zertifizierungsstelle auf dem Telefon
installiert ist (*Einstellungen → Sicherheit → Verschlüsselung und
Anmeldedaten → Zertifikat installieren*); die App vertraut solchen
Zertifikaten nur für den eigenen Server, nicht für ihre Updates. Ohne HTTPS
verbindet sich die App nicht: Klartext (`http://`) lehnt sie ab, auch im
Heimnetz.

<p>
<img src="Android-App/playstore/de-CH/phone/1-collection.png" width="240" alt="Sammlung in der App">
<img src="Android-App/playstore/de-CH/phone/6-set-detail-dark.png" width="240" alt="Set-Detail im dunklen Design">
</p>

Die Bilder entstehen in den Robolectric-Tests (`PlayStorePhotoTest`); weitere liegen unter
[`Android-App/playstore/`](Android-App/playstore/).

### Installieren

Heute führt der Weg über Google Play. Eine freie Fassung ohne Google-Dienste ist **geplant**: Der Code baut sie,
aber ein signiertes APK ist noch nicht veröffentlicht, und bei F-Droid ist sie nicht.

| | Google Play | Freie Fassung (geplant; heute selbst bauen) |
| --- | --- | --- |
| Bezug | <https://play.google.com/store/apps/details?id=ch.brickinventoryapp> | `./gradlew -Pdistribution=foss assembleRelease` (unten); signiertes APK und F-Droid sind offen ([`docs/RELEASING.md`](docs/RELEASING.de.md)) |
| Updates | über Play | neu bauen |
| Barcode-Scan | ML Kit (Google-Play-Dienste) | ZXing |
| Setnummer als Text lesen | ja | nein |
| Passkeys | ab Android 11 | ab Android 14 (Anbieter des Systems) |

Beide tragen verschiedene Schlüssel: Android nimmt die eine nicht als Update der anderen an. Wer
wechselt, deinstalliert, installiert die andere und meldet sich neu an; die Sammlung liegt auf dem
Server und bleibt. Wie die freie Fassung entsteht und wie man sie vergleicht:
[`docs/REPRODUCIBLE-BUILDS.md`](docs/REPRODUCIBLE-BUILDS.de.md).

Selbst bauen:

```bash
cd Android-App
./gradlew assembleRelease                          # Play-Fassung → app/build/outputs/apk/release/
./gradlew -Pdistribution=foss assembleRelease      # freie Fassung, ohne Google-Bibliotheken
```

Jedes Etikett `android-v…` auf `main` signiert das App-Bundle mit dem Upload-Schlüssel und
liefert es in Play ein. Sobald der Schlüssel der freien Fassung eingerichtet ist, signiert derselbe Lauf auch
sie und hängt sie an das Release
([Android-Release](https://github.com/addict85/BrickInventory/actions/workflows/android-release.yml),
[`docs/ANDROID-RELEASE.md`](docs/ANDROID-RELEASE.de.md)).

Bis zum 17.12.2026 lag an jeder Release ein APK mit dem früheren eigenen Schlüssel; die Links
`…/releases/latest/download/BrickInventory.apk` und `…/apk-neuste/…` liefern keine Fassung mehr.
Eine so installierte App wechselt zu Play (deinstallieren, neu
installieren, neu anmelden; `docs/ANDROID-RELEASE.md`, „Umstellung vom 17.12.2026“).

---

## Aufbau

```
Web-App/       Node.js + TypeScript + Express, PostgreSQL, Docker
Android-App/   Kotlin + Jetpack Compose, Hilt, Retrofit, CameraX + ML Kit (play) bzw. ZXing (foss)
```

| | Web-App | Android-App |
| --- | --- | --- |
| Sprache | TypeScript | Kotlin |
| Tests | rund 900 Testdateien (Node, Browser, Datenbank) | rund 680 Testdateien (JUnit, Robolectric) |
| Laufzeit | Node 26, PostgreSQL 18 | Android 11+ (API 30) |

Die Begründung einer Änderung steht in ihrer Commit-Nachricht (`git log -p`,
seit dem 23.12.2026 englisch, davor deutsch);
was Betreiber beim Update tun, in
[`Web-App/docs/ops/UPGRADE.md`](Web-App/docs/ops/UPGRADE.de.md), eine kurze Liste in
[`Web-App/CHANGELOG.md`](Web-App/CHANGELOG.de.md), für die App in
[`Android-App/CHANGELOG.md`](Android-App/CHANGELOG.de.md). Die
Invarianten der App stehen in
[`Android-App/INVARIANTEN.md`](Android-App/INVARIANTEN.md).

Das vollständige Datenbankschema steht in
[`Web-App/db/schema-snapshot.sql`](Web-App/db/schema-snapshot.sql) — erzeugt aus
einer frischen Datenbank, zum Lesen. Eine neue Installation bekommt ihr
Schema aus `db/base.sql` und danach die jüngeren `db/migrations/`; nach einer
Migration beide Dateien mit `npm run build && npm run schema:snapshot` neu
schreiben (braucht `pg_dump`; der Schema-Test meldet einen veralteten Stand).

---

## Entwickeln

```bash
# Web-App
cd Web-App && npm ci --ignore-scripts && npm rebuild esbuild
npm run build
TEST_DATABASE_URL=postgres://…  REQUIRE_DB=1  npm test

# Android-App
cd Android-App && ./gradlew testDebugUnitTest
```

`REQUIRE_DB=1` ist nicht optional: Ohne die Variable überspringen die
Datenbank-Suiten sich selbst, und der Lauf ist grün, ohne die Hälfte geprüft
zu haben.

Ausführliche Anleitungen: [`Web-App/README.md`](Web-App/README.de.md) ·
[`Android-App/README.md`](Android-App/README.de.md)

---

## Lizenz und Mitwirken

Copyright © 2026 Marco Bigolin und die Mitwirkenden von BrickInventory.

BrickInventory steht unter der **GNU Affero General Public License 3.0 oder später**
([`LICENSE`](LICENSE), SPDX `AGPL-3.0-or-later`): frei nutzbar, änderbar und selbst zu
betreiben; wer eine veränderte Fassung weitergibt oder als Dienst übers Netz anbietet, legt
deren Quellcode unter derselben Lizenz offen. Eingebundene Schriften und Bibliotheken behalten
ihre eigenen Lizenzen (jeweils daneben, z. B. `Web-App/public/vendor/*/LICENSE*`).

Beiträge aus einem Fork tragen ein Sign-off nach dem Developer Certificate of Origin:
[`CONTRIBUTING.md`](CONTRIBUTING.de.md). Sicherheitslücken bitte vertraulich melden:
[`SECURITY.md`](SECURITY.de.md).

---

## Marken und Datenquellen / Trademarks and data sources

LEGO® is a trademark of the LEGO Group, which does not sponsor, authorize or endorse this project.
Set, part and price data come from Rebrickable, Brickset, BrickLink and Brick Owl through each operator's own
API keys; BrickInventory is not endorsed or certified by these providers. Terms, attribution and
what the server fetches from lego.com: [`docs/THIRD-PARTY-DATA.md`](docs/THIRD-PARTY-DATA.md).

---

## Für Prüfende

[`docs/REVIEW-STANDARD.de.md`](docs/REVIEW-STANDARD.de.md) sagt, wie geprüft und benotet wird, und führt die
bisherigen Ergebnisse; [`docs/PRUEFUNG.md`](docs/PRUEFUNG.md) zeigt, wo was steht. Dazu: Selbstbewertung nach
[OWASP ASVS 4.0.3 Stufe 2](docs/ASVS-L2.de.md), Ablauf für einen
[Usability-Test](docs/USABILITY-TEST.de.md) und die
[TalkBack-Checkliste der App](Android-App/docs/TALKBACK-CHECKLIST.de.md).
