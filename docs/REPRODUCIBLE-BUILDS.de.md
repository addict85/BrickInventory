# Reproduzierbare Builds

*Deutsch · [English](REPRODUCIBLE-BUILDS.md)*

Wer den Quellen traut, soll prüfen können, dass ein veröffentlichtes Artefakt aus genau diesen Quellen
stammt, ohne der CI zu trauen. Dieses Dokument sagt, was dafür eingerichtet ist, wie man es selbst
prüft und was (noch) nicht reproduzierbar ist. Geprüft wird es von
`.github/workflows/reproducible.yml` (wöchentlich und von Hand).

## Android: freie Fassung (`foss`)

**Ziel:** Das unsignierte `app-release-unsigned.apk` eines Etiketts `android-v…` ist Byte für Byte
gleich, wer es auch baut; das veröffentlichte `BrickInventory-foss-<fassung>.apk` unterscheidet sich
davon nur durch die Signatur. Das ist auch die Bedingung, unter der F-Droid unser APK
veröffentlicht (`docs/RELEASING.md`, „F-Droid“).

**Was es festhält:**

- Gradle per Wrapper mit amtlicher Prüfsumme (`tools/gradle-wrapper-check.py`), jede Abhängigkeit
  mit Prüfsumme bzw. Signatur (`gradle/verification-metadata.xml`) und fester Fassung je Klassenpfad
  (`*/gradle.lockfile`, für `foss` zusätzlich `app/gradle-foss.lockfile`).
- AGP, R8 und Kotlin aus dem Versionskatalog; das Baseline Profile liegt eingecheckt unter
  `app/src/release/generated/`, wird beim Bau also nicht gemessen.
- `versionCode` = 200 000 000 + Anzahl Commits, `versionName` aus `git describe --match android-v*`
  (`AppRelease.kt`): Beides braucht die **volle Git-Geschichte**, sonst andere Werte.
- Keine Uhrzeit, kein Pfad, kein Benutzername im Ergebnis: Das prüft der zweite Bau in
  `reproducible.yml` mit anderem Ordner, anderem Gradle-Verzeichnis, anderer Zeitzone, anderem
  Gebietsschema und anderer umask.

**Selbst prüfen** (Linux, JDK 21 Temurin, Android SDK mit der `compileSdk` aus `Sdk.kt`):

```sh
git clone https://github.com/addict85/BrickInventory.git && cd BrickInventory
git checkout android-v<fassung>
cd Android-App
./gradlew --no-daemon --no-build-cache -Pdistribution=foss :app:assembleRelease
gh release download android-v<fassung> --pattern 'BrickInventory-foss-*.apk'
apksigcopier compare BrickInventory-foss-*.apk --unsigned app/build/outputs/apk/release/app-release-unsigned.apk \
  && echo "gleich bis auf die Signatur"
```

Bei einem Unterschied zeigt `diffoscope <veröffentlicht> <eigener Bau>`, wo.

**Ehrlich offen:**

- **Noch ohne Nachweis über die Zeit.** `reproducible.yml` vergleicht zwei Bauten derselben Stunde
  auf demselben Runner-Image. Ob ein Bau Monate später auf anderem System gleich ausfällt, zeigt erst
  der Vergleich gegen ein Release (Eingabe `tag`) bzw. F-Droids eigener Bau.
- **JDK und SDK** gehören zur Umgebung: Ein anderer JDK-Major oder andere Build-Tools können die
  Bytes ändern. Verwendet werden JDK 21 und die Build-Tools, die AGP vorgibt.
- **`META-INF/version-control-info.textproto`:** AGP schreibt den Commit ins APK. Gleich bei gleichem
  Commit; ein Bau aus einem Quell-Archiv ohne `.git` weicht ab (und hat ohnehin andere Fassungsnummern).

## Android: Play-Fassung

Nicht reproduzierbar prüfbar und nicht Ziel: Google Play signiert das Bundle neu und baut daraus je
Gerät eigene APKs. Nachweisbar ist die Herkunft des eingelieferten Bundles
(`android-attestation.yml`, `docs/ANDROID-RELEASE.md`).

## Web-App: Docker-Images

**Was es festhält** (`docker-publish.yml`):

- Basis-Images per Digest (`release-guard.js` prüft das), Node-Pakete per `npm ci` aus
  `package-lock.json` mit Integritätsprüfsummen, ohne Installationsskripte ausser esbuild.
- `SOURCE_DATE_EPOCH` = Zeit des Commits, `rewrite-timestamp=true`: Datei- und Bildzeiten folgen dem
  Commit statt der Uhr; `dist/version.json` trägt dieselbe Zeit (`scripts/version.js`).
- Gebaut ohne Cache (`no-cache: true`).
- Was die Werkzeuge über Tag und Stunde notieren, wird entfernt: das Protokoll von `apk` und das Datum,
  das `adduser` in `/etc/shadow` schreibt.

**Selbst prüfen** (das Manifest einer Plattform, ohne Bescheinigungen):

```sh
git checkout <commit> && export SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)
docker buildx build --no-cache --platform linux/amd64 --provenance=false --sbom=false \
  --build-arg APP_VERSION=sha-$(git rev-parse --short=7 HEAD) \
  --output type=oci,dest=image.tar,rewrite-timestamp=true --metadata-file meta.json -f Web-App/Dockerfile Web-App
jq -r '."containerimage.digest"' meta.json
docker buildx imagetools inspect addict85/brickinventory:sha-<commit> --raw | jq '.manifests[] | select(.platform.architecture=="amd64") | .digest'
```

`reproducible.yml` baut genau so zweimal auf zwei frischen Buildern und vergleicht die Digests.

**Ehrlich offen:**

- **Alpine-Pakete:** `apk add` im Laufzeit-Image (su-exec, OpenSSL, BusyBox) ist nur nach unten
  begrenzt bzw. auf die Fassung der Basis gepinnt; Alpines Paketquelle bewegt sich. Ein Neubau Wochen
  später kann neuere Pakete und damit einen anderen Digest ergeben. Dasselbe gilt für `libxml2` im
  PostgreSQL-Image.
- **Index-Digest:** Das veröffentlichte Multi-Arch-Index enthält Provenance und SBOM, die Lauf-ID
  und Bauzeit tragen; es ist pro Lauf einzigartig. Vergleichbar ist das Manifest je Plattform.
- **arm64** wird auf einem eigenen Runner gebaut; der CI-Vergleich deckt nur amd64 ab.
- **Caddy-Image:** `xcaddy` baut Go-Module aus dem Netz; es ist nicht in den Vergleich einbezogen.
- **Build-Argument `APP_VERSION`:** Es steht in `dist/version.json`; ein Nachbau muss denselben Wert
  setzen (`sha-<commit>` für Bauten von `main`).
