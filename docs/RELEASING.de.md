# Releases

*Deutsch · [English](RELEASING.md)*

Wie der Maintainer eine Fassung veröffentlicht: die Web-App als Docker-Images nach
[Semantic Versioning](https://semver.org/lang/de/), die Android-App über Google Play und als freies
APK ohne Google-Dienste, und wie F-Droid dazukommt. Nichts davon geschieht von selbst: Ein Etikett
setzt nur der Maintainer.

| Was | Etikett | Ergebnis |
| --- | --- | --- |
| Web-App | `vX.Y.Z` | Images `X.Y.Z`, `X.Y`, `latest`; GitHub-Release mit dem CHANGELOG-Abschnitt |
| Android-App | `android-v…` | Bundle in Google Play; GitHub-Release, mit `BrickInventory-foss-<fassung>.apk`, falls die freie Fassung eingerichtet ist |

Ein Bau von `main` veröffentlicht weiterhin `edge` und `sha-<commit>`; `latest` heisst ab jetzt
«neuestes Release» (`Web-App/docs/ops/UPGRADE.md`, „`latest` ist das neueste Release“). GitHubs
Marke „Latest“ folgt dem: Nur das neueste Release der Web-App trägt sie, nie ein Android-Release.

## Rhythmus und Vorabfassungen

Eine Richtschnur, kein Versprechen:

- **Änderungen sammeln.** Höchstens alle zwei Wochen eine Minor-Fassung; Gemergtes wartet unter `[Unreleased]`.
  Sofort eine Patch-Fassung nur bei einem Sicherheitsproblem, Datenverlust oder einer App, die nicht mehr startet
  oder sich nicht anmelden kann.
- **Zuerst ausprobieren.** Das Image `edge` ist der neuste Stand von `main`. Vor dem Etikett einige Tage auf einem
  eigenen Server mit einer Kopie echter Daten laufen lassen; das ist die Vorabfassung. Die Prüfung nimmt nur
  `vX.Y.Z` an: Etiketten wie `v2.3.0-rc.1` weist sie ab.
- **Server vor App.** Die Android-App erst veröffentlichen, wenn die nötige Server-Fassung da ist.

## Einmalig einrichten

1. **Tag-Ruleset auch für `v*`.** *Settings → Rules → Rulesets* → das Ruleset der Etiketten
   (`docs/ANDROID-RELEASE.md`, Schritt 2) bekommt zusätzlich das Muster `v*`, mit *Restrict
   creations*, *Restrict updates* und *Restrict deletions*. Ohne das bricht die Freigabe ab
   („No active tag ruleset … matches vX.Y.Z“): Ein Etikett darf nur der Inhaber setzen, und es wird
   nie verschoben.
2. **Environment `docker-hub` bleibt auf `main`.** Keine Regel für Etiketten eintragen: Der
   Etikett-Push stösst nur einen Lauf auf `main` an (`release-dispatch`), und erst der kommt an die
   Docker-Hub-Zugänge.
3. **Schlüssel der freien Android-Fassung** (freiwillig; einmal, lokal, nie im Repository). Ohne alle Werte
   unten geht ein Release nur über Google Play, die freie Fassung entfällt; sind nur einige gesetzt, bricht der
   Lauf ab:

   ```sh
   keytool -genkeypair -keystore foss.jks -alias foss -keyalg RSA -keysize 4096 -validity 10000 \
     -dname "CN=BrickInventory foss"
   keytool -list -v -keystore foss.jks -alias foss | grep SHA256   # Fingerabdruck notieren
   base64 -w0 foss.jks                                             # für das Secret
   ```

   Im Environment `release` als *Environment secrets*: `FOSS_KEYSTORE_BASE64`,
   `FOSS_KEYSTORE_PASSWORD`, `FOSS_KEY_ALIAS`, `FOSS_KEY_PASSWORD`. Als *Variable*
   `ANDROID_FOSS_CERT_SHA256`: der SHA-256-Fingerabdruck (mit oder ohne Doppelpunkte). Ohne Variable
   signiert der Keystore nichts und der Lauf bricht ab. Den Keystore sicher verwahren: Wer ihn verliert, kann der freien Fassung
   keine Updates mehr liefern (Android nimmt nur denselben Schlüssel an).
4. **Server für Passkeys der freien Fassung:** Betreiber, deren Nutzer die freie Fassung verwenden,
   tragen deren Fingerabdruck zusätzlich in `PASSKEY_ANDROID_CERTIFICATES` ein
   (`Web-App/.env.example`), was die eingebauten der veröffentlichten App ergänzt; dieselbe Liste bindet auch den Geräteschlüssel der Schrittprüfung.

## Web-App: eine Fassung veröffentlichen

1. **Abschnitt schreiben.** In `Web-App/CHANGELOG.md` wird `## [Unreleased]` zu
   `## [X.Y.Z] - JJJJ-MM-TT`; darüber ein neues, leeres `## [Unreleased]`. Unten die Links ergänzen:
   `[Unreleased]: …/compare/vX.Y.Z...HEAD` und `[X.Y.Z]: …/compare/vVORHER...vX.Y.Z`.
   - **MAJOR**: ein Schritt unter „Brechende Schritte je Fassung“ (UPGRADE.md) oder ein entfernter
     Ausweichweg aus `compat.json`. **MINOR**: neue Funktion, neue Einstellung. **PATCH**: nur Fehler.
2. **Fassung setzen:** `cd Web-App && npm version X.Y.Z --no-git-tag-version` (ändert
   `package.json` und `package-lock.json`). `npm run lint` meldet, wenn `compat.json` einen
   Ausweichweg mit dieser Fassung beenden will.
3. **Pull Request** mit beidem, auf `main` mergen. Warten, bis `CI` und danach `Web-App`
   (`docker-publish.yml`) für diesen Commit grün sind: Ein Release baut nichts, es gibt das schon
   gebaute, geprüfte und signierte Image frei.
4. **Etikett setzen** auf den Merge-Commit, signiert, falls du einen Signaturschlüssel hast (`-s`; sonst `git tag -a`).
   Das Release hängt nicht daran: Es stützt sich auf die Regel für Etiketten und die Signatur des Images. Die
   Etiketten bis `v2.2.0` sind unsigniert.

   ```sh
   git fetch origin && git tag -s vX.Y.Z -m "BrickInventory X.Y.Z" origin/main
   git push origin vX.Y.Z
   ```

5. **Was dann geschieht** (*Actions → Web-App*): Der Lauf des Etiketts startet nur einen Lauf auf
   `main` mit `release=vX.Y.Z`. Der prüft (`release-gate.sh`): Form `vX.Y.Z`, Etikett (kein Zweig) auf
   einem Commit von `main` mit grüner CI, `package.json` und CHANGELOG nennen die Fassung, Etiketten
   sind geschützt. Dann sucht `promote` das signierte Image des letzten Commits unter `Web-App/`,
   prüft dessen Signatur (Identität `docker-publish.yml@refs/heads/main`) und setzt `X.Y.Z`, `X.Y`
   und `latest` auf genau diesen Digest. Ein älteres Patch-Release (z. B. `1.1.5` nach `1.2.0`)
   setzt nur `1.1.5` und `1.1`, nie `latest`. Zuletzt legt `github-release` das Release mit dem
   CHANGELOG-Abschnitt und den Digests an.
6. **Prüfen:** `BRICK_TAG=X.Y.Z sh scripts/ops/check-image.sh` auf einem Testrechner; das Release
   unter *Releases* nennt dieselben Digests.

Schlägt Schritt 5 fehl, steht der Grund im Lauf. Das Etikett bleibt; nach der Korrektur auf `main`
startet *Actions → Web-App → Run workflow* (Zweig `main`, `release` = `vX.Y.Z`) die Freigabe erneut,
solange die Korrektur das Etikett nicht verschieben muss. Muss sie das, gilt die nächste Patch-Fassung.

**Zu 1.0.0:** Die Fassung 1.0.0 (17.12.2026) hat kein Etikett. Wer sie nachträglich markieren will,
setzt `v1.0.0` auf den Commit von `main`, auf dem `package.json` 1.0.0 nennt (`git log -S'"version":
"1.0.0"' -- Web-App/package.json`); das Image dazu muss es dann noch geben. Sonst ist die erste
markierte Fassung die nächste.

## Android: Google Play und freie Fassung

Die freie Fassung erscheint erst, wenn ihr Schlüssel hinterlegt ist (Einrichtung, Schritt 3).

Der Ablauf über `android-v…` bleibt wie in `docs/ANDROID-RELEASE.md`. Neu baut `android-release.yml`
aus demselben Commit die freie Fassung (`-Pdistribution=foss`, Job `foss-build`, ohne Secrets und
ohne Cache), signiert sie mit dem eigenen Schlüssel (`foss-sign`, nur `.github/scripts/foss`),
bescheinigt sie (`android-foss-attestation.yml`) und hängt sie als einzige Datei an das Release.
Prüfen:

```sh
gh attestation verify BrickInventory-foss-<fassung>.apk --repo addict85/BrickInventory \
  --signer-workflow addict85/BrickInventory/.github/workflows/android-foss-attestation.yml
apksigner verify --print-certs BrickInventory-foss-<fassung>.apk   # = ANDROID_FOSS_CERT_SHA256
```

Nach einer Änderung an Abhängigkeiten: *Actions → Android-App → Run workflow* mit `checksums`. Der
Lauf schreibt `verification-metadata.xml`, die Lockfiles beider Fassungen (`gradle.lockfile`,
`app/gradle-foss.lockfile`) und die Lizenzberichte
(`app/src/{play,foss}/assets/third_party_licenses.json`) und schlägt sie als Pull Request vor. Von
Hand: `./gradlew :app:licenseReport` und `./gradlew -Pdistribution=foss :app:licenseReport`.

## F-Droid

F-Droid baut selbst aus den Quellen und veröffentlicht unser signiertes APK, wenn sein Bau dieselben
Bytes ergibt (`docs/REPRODUCIBLE-BUILDS.md`). Aufnahme, einmal:

1. Eine Fassung mit freier Fassung veröffentlichen (oben) und *Actions → Reproducible builds → Run
   workflow* mit dem Etikett starten: Der Lauf muss grün sein.
2. Fork von <https://gitlab.com/fdroid/fdroiddata>; `Android-App/fdroid/ch.brickinventoryapp.yml`
   nach `metadata/` kopieren und ausfüllen: `VERSION` und `versionCode` aus
   `output-metadata.json` des Releases, `AllowedAPKSigningKeys` = `ANDROID_FOSS_CERT_SHA256` klein
   geschrieben ohne Doppelpunkte.
3. Lokal prüfen: `fdroid lint ch.brickinventoryapp && fdroid build -v -l ch.brickinventoryapp`.
4. Merge Request bei fdroiddata, mit Verweis auf dieses Dokument.

Offen bleibt: F-Droid kann `versionName` und `versionCode` nicht selbst lesen (sie kommen aus Git,
`AppRelease.kt`), darum `UpdateCheckMode: None`; jede neue Fassung braucht einen Eintrag unter
`Builds` (oder später eine Datei mit beiden Werten im Repository). Bildschirmfotos liegen nur unter
`Android-App/playstore/`; für F-Droid gehören sie nach
`Android-App/fastlane/metadata/android/<sprache>/images/phoneScreenshots/`.
