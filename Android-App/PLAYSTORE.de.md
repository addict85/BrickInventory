# Veröffentlichung im Google Play Store

*Deutsch · [English](PLAYSTORE.md)*

> **Stand: aktiv.** Die Einlieferung läuft über den Job `play` in
> `.github/workflows/android-release.yml` (nicht über eine eigene,
> gleichnamige Aktion) — ausführlich dokumentiert in
> [`docs/ANDROID-RELEASE.md`](../docs/ANDROID-RELEASE.de.md), Abschnitte 6
> (Upload-Schlüssel) und 7 (`PLAY_SERVICE_ACCOUNT_JSON`). Google Play ist der
> einzige Vertriebsweg der App; an GitHub hängt kein APK mehr. Diese Datei
> beschreibt nur noch, was zusätzlich in der **Play Console selbst** einmalig
> einzurichten ist — reine Verwaltungsarbeit, die keine Schnittstelle abnimmt.
> Für alles rund um Secrets, Schlüssel und den Workflow-Ablauf gilt
> ausschliesslich `docs/ANDROID-RELEASE.md`; bei Widerspruch hat jene Datei
> Vorrang.

---

## Kurzfassung

| | |
| --- | --- |
| Was hochgeht | Android App Bundle (`.aab`), nicht APK |
| Paketname | `ch.brickinventoryapp` — **nach der ersten Veröffentlichung unveränderlich** |
| Auslöser | automatisch nach einem grünen Baulauf zu einem Etikett `android-v…`, oder von Hand (Actions → *Android release* → Run workflow, Eingabe das Etikett) |
| Spur/Status | über die Repository-Variablen `PLAY_TRACK` (Vorgabe `internal`) und `PLAY_STATUS` (Vorgabe `completed`: die Fassung wird direkt eingereicht; `draft` legt sie nur als Entwurf ab) |
| App-Signatur | Play App Signing mit einem von Google erzeugten Schlüssel (seit 23.11.2026; unten, Schritt 2); du lieferst nur mit deinem eigenen **Upload-Schlüssel** (`docs/ANDROID-RELEASE.md`, Abschnitt 6) |

---

## Was du einmalig in der Play Console tun musst (nicht automatisierbar)

### 1. Entwicklerkonto

Ein Google-Play-Entwicklerkonto kostet **einmalig 25 USD**. Bei einem
*persönlichen* Konto (kein Firmenkonto) verlangt Google seit 2023 zusätzlich:
Vor der ersten Produktionsveröffentlichung müssen **mindestens 12 Testende
14 Tage lang** in einem geschlossenen Test gewesen sein. Das ist keine
Formalität, die sich überspringen lässt — plane die Zeit ein.

### 2. Die App anlegen — und die erste Fassung von Hand hochladen

**Das ist der Punkt, an dem die meisten hängenbleiben.** Die
Android-Publisher-API kann eine App **nicht anlegen**. Solange der Paketname
`ch.brickinventoryapp` in deinem Konto nicht existiert, antwortet jeder
Automatiklauf mit `Package not found`.

Also:

1. Play Console → **App erstellen**, Name *BrickInventory Manager*, Sprache,
   App/Spiel, kostenlos/kostenpflichtig.
2. App-Signatur: Play App Signing mit dem von Google erzeugten Schlüssel (so eingerichtet am
   23.11.2026, SHA-256 `A9:AE:57:70:…:DD:0F`). Der Wert steht in
   `tools/release-certificate.sha256` und muss auf jedem Server in
   `PASSKEY_ANDROID_CERTIFICATES` stehen (`docs/ANDROID-RELEASE.md`, Umstellung Punkt 4).
   Früher aus GitHub installierte APKs tragen einen anderen Schlüssel und lassen sich nicht
   über Play aktualisieren: einmal deinstallieren und aus Play installieren.
3. Ein mit deinem Upload-Schlüssel signiertes Bundle **von Hand** hochladen
   (Artefakt `bundle-signiert` eines Release-Laufs: `docs/ANDROID-RELEASE.md`,
   Abschnitt 7.5).
4. Damit einen Release im internen Test anlegen und speichern.

Ab diesem Moment — und erst ab dann — funktioniert der Automatiklauf
(`play`-Job).

### 3. Dienstkonto für die Schnittstelle

Siehe `docs/ANDROID-RELEASE.md`, Abschnitt 7 — dort steht das vollständig,
inklusive des Secrets `PLAY_SERVICE_ACCOUNT_JSON`.

### 4. Pflichtangaben in der Play Console

Ohne diese lässt sich nichts veröffentlichen, und keine davon lässt sich
automatisieren:

- **Datenschutzerklärung** als öffentlich erreichbare URL. Die App verlangt
  Kamera-Zugriff — ohne Erklärung geht gar nichts.
- **Datensicherheits-Formular**. Relevant für diese App: Kamera (Barcode- und
  Texterkennung), Konto-/Anmeldedaten gegenüber deinem eigenen Server.
  Gegenstellen der App (dieselbe Liste steht in der App unter Einstellungen →
  Datenschutz):
  - die von dir betriebene Web-App — alle Daten des Kontos;
  - **Google Play-Dienste** für Barcode-Scan und Texterkennung (ML Kit, Modelle
    nachgeladen, Erkennung auf dem Gerät) und Passkeys (Credential Manager); den
    Kanal von ML Kit für Nutzungsstatistiken an Google nimmt die App heraus;
  - fremde Websites (BrickLink, Hersteller-Anleitungen) nur auf Tipp, im Browser.
  Bilder laden nie direkt von einem CDN, sondern über den Proxy deines Servers.
- **Inhaltsbewertung** (Fragebogen).
- **Zielgruppe**.
- **Store-Eintrag**: Kurz- und Vollbeschreibung, App-Symbol (512×512),
  Grafikbanner (1024×500), mindestens 2 Screenshots je Formfaktor. Die Texte
  liegen unter `playstore/listing/<Sprache>/` (`title.txt` höchstens 30,
  `short_description.txt` höchstens 80, `full_description.txt` höchstens
  4000 Zeichen; `de-CH`, `en-US`, `fr-FR` und `it-IT`) und werden von Hand in die Play Console
  kopiert — der `play`-Job liefert nur das Bundle ein.

### Screenshots

Die Aufnahmen für den Store-Eintrag entstehen automatisch aus der Beispielwelt der Tests
(Robolectric und Roborazzi, `app/src/test/.../PlayStorePhotoTest.kt`):

```
./gradlew :app:testDebugUnitTest --tests '*PlayStorePhotoTest' -Pplaystore=true
```

Sie entstehen je Sprache des Store-Eintrags und liegen danach unter `playstore/<Sprache>/` (`de-CH`,
`en-US`, `fr-FR`, `it-IT`, dieselben Namen wie unter `playstore/listing/`): je `phone/` (sieben, hell
und dunkel, 1233 × 2193; das sechste zeigt die Set-Seite mit Marktwert, Kaufpreis und Preisverlauf, das
siebte das Scannen mit einer Beispielschachtel statt des Kamerabilds),
`tablet7/` (drei, 1200 × 1920) und `tablet10/` (drei, 1600 × 2560), nummeriert in der Reihenfolge für
die Play Console. In der Play Console gehören sie zur gleichnamigen Sprache des Store-Eintrags. Die App
zeigt Französisch und Italienisch mit Schweizer Beträgen (1’863.90), Englisch in ihrer englischen Form.
`playstore/feature-graphic.png` ist das
Grafikbanner. Ohne `-Pplaystore=true` überspringt der Testlauf (auch die CI) sie, damit die
Bilder nur auf Wunsch neu entstehen. Die Grössen halten Googles Regel ein (Seitenverhältnis
höchstens 2:1).

Die Aufnahmen sind reine Bildschirmfotos ohne Bildunterschrift; wer Unterschriften will, setzt
sie in der Play Console oder mit einem Bildwerkzeug darüber. Die Set-Bilder sind die
gezeichneten Platzhalter aus `core-ui/src/testFixtures/resources/beispielbilder`: Echte
Set-Fotos (LEGO, Rebrickable) sind fremde Bilder mit Urheberrecht und gehören weder ins
Repository noch in einen Store-Eintrag ohne Erlaubnis.

Auch die Namen sind erfunden: `StoreSamples` (neben dem Test) ersetzt in der Beispielwelt Setnamen,
Themen, Figuren und Setnummern realer Produkte („Aurora Star Cruiser“, „Space“, 90101-1 …) und
zeigt elf Sets; `StoreSamplesTest` wird rot, sobald ein echter Name oder eine LEGO-Setnummer
zurückkommt. Die Texte nennen LEGO® nur im Hinweis am Ende der Vollbeschreibung („nicht mit der
LEGO Gruppe verbunden“), nie am Anfang.

---

## Was der `play`-Job automatisch tut

Nach einem grünen Baulauf zu einem Etikett `android-v…` (oder von Hand
angestossen, siehe oben):

1. prüft `PLAY_SERVICE_ACCOUNT_JSON`; fehlt es, bricht der Lauf ab (Play ist der
   einzige Vertriebsweg);
2. liest alle Tracks: liegt der versionCode nicht über dem höchsten in Play, wird
   nichts eingeliefert; liegt genau dieser Code schon in der Spur, war es eine
   Wiederholung;
3. liefert das mit dem Upload-Schlüssel signierte und bescheinigte Bundle ein
   (Prüfsumme des Signierjobs) über die Android Publisher API — mit den
   Release-Skripten von `main`, ohne Projektcode, ohne Drittaktion;
4. legt es in der Spur `PLAY_TRACK` (Vorgabe `internal`) mit Status
   `PLAY_STATUS` (Vorgabe `completed`, also direkt eingereicht) ab; danach legt
   `release` die GitHub-Release des Etiketts als Eintrag ohne Anhang an.

### Versionsnummern

Nichts zu tun. `build-logic/convention/src/main/kotlin/ch/brickinventoryapp/buildlogic/AppRelease.kt` erzeugt bei jedem Bau:

```
versionCode = 200_000_000 + Anzahl Commits auf dem gebauten Stand
versionName = aus `git describe --tags`
```

Der `versionCode` steigt damit von allein und ist nie kleiner als ein
früherer — genau das verlangt Play. Google warnt bei der **ersten**
Veröffentlichung, der Versionscode sei „deutlich höher als der vorherige"
(es gibt ja noch keinen) — das ist erwartet, keine Fehlkonfiguration. Ein
Etikett auf einem älteren Commit von `main` lehnt der Job `play` ab („not above“).

---

## Wenn etwas schiefgeht

| Meldung | Ursache |
| --- | --- |
| `Package not found` | Schritt 2 fehlt — die erste Fassung muss von Hand in die Console. |
| `The caller does not have permission` | Dienstkonto nicht (oder noch nicht wirksam) in der Play Console berechtigt, siehe `docs/ANDROID-RELEASE.md` Abschnitt 7. |
| `PLAY_SERVICE_ACCOUNT_JSON is missing` | Secret fehlt in der Environment `release` (Abschnitt 7). |
| „Versionscode deutlich höher als der vorherige" | Erwartet bei der ersten Veröffentlichung (siehe oben), keine Aktion nötig. |
| Bundle trägt ein anderes als das hinterlegte Upload-Zertifikat | `UPLOAD_*`-Secrets und `ANDROID_UPLOAD_ZERT_SHA256` prüfen (`docs/ANDROID-RELEASE.md` Abschnitt 6) — der Lauf bricht dafür mit eigener Meldung ab, bevor Play es tut; trägt es das App-Zertifikat, bricht *Bundle und APK prüfen* ab. |

## Was dieser Aufbau bewusst *nicht* tut

- **Kein automatisches Anlegen der App** in der Play Console (siehe oben).
- **Kein automatisches Hochstufen** von `internal` nach `production`.
- **Kein Einreichen ohne Freigabe.** Die Vorgabe `completed` reicht die Fassung
  direkt ein; die Schranke davor bleibt die Freigabe der Environment `release`
  im Release-Lauf. Wer wieder erst in der Console ansehen will, setzt
  `PLAY_STATUS=draft`.
