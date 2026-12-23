# Mitwirken an BrickInventory

*Deutsch · [English](CONTRIBUTING.md)*

Beiträge sind willkommen: Fehlermeldungen, Verbesserungsvorschläge, Übersetzungen und Code.
*Contributions are welcome. Issues and pull requests may be written in English.*

## Lizenz und Herkunft der Beiträge (DCO)

BrickInventory steht unter der **GNU Affero General Public License 3.0 oder später**
(`AGPL-3.0-or-later`, siehe [`LICENSE`](LICENSE)). Jeder Beitrag steht unter derselben
Lizenz.

Jeder Commit trägt eine Herkunftsbestätigung nach dem
[Developer Certificate of Origin 1.1](https://developercertificate.org/): Mit der Zeile

```
Signed-off-by: Vorname Nachname <adresse@example.org>
```

bestätigst du, dass du den Beitrag unter der Projektlizenz einreichen darfst — weil du ihn
selbst geschrieben hast oder weil er bereits unter einer verträglichen Lizenz steht. Git
setzt die Zeile mit `git commit -s`. Der volle Wortlaut:

> Developer Certificate of Origin
> Version 1.1
>
> Copyright (C) 2004, 2006 The Linux Foundation and its contributors.
>
> Everyone is permitted to copy and distribute verbatim copies of this
> license document, but changing it is not allowed.
>
> Developer's Certificate of Origin 1.1
>
> By making a contribution to this project, I certify that:
>
> (a) The contribution was created in whole or in part by me and I
>     have the right to submit it under the open source license
>     indicated in the file; or
>
> (b) The contribution is based upon previous work that, to the best
>     of my knowledge, is covered under an appropriate open source
>     license and I have the right under that license to submit that
>     work with modifications, whether created in whole or in part
>     by me, under the same open source license (unless I am
>     permitted to submit under a different license), as indicated
>     in the file; or
>
> (c) The contribution was provided directly to me by some other
>     person who certified (a), (b) or (c) and I have not modified
>     it.
>
> (d) I understand and agree that this project and the contribution
>     are public and that a record of the contribution (including all
>     personal information I submit with it, including my sign-off) is
>     maintained indefinitely and may be redistributed consistent with
>     this project or the open source license(s) involved.

Mit KI-Werkzeugen erzeugter Code ist erlaubt; du bestätigst mit dem Sign-off, dass du ihn
geprüft hast und einreichen darfst.

## Sicherheitslücken

Bitte **nicht** als öffentliches Issue melden, sondern wie in [`SECURITY.md`](SECURITY.de.md)
beschrieben.

## Lokal starten und prüfen

Abschnitt „Entwickeln“ im [`README.md`](README.de.md), ausführlich in
[`Web-App/README.md`](Web-App/README.de.md) und [`Android-App/README.md`](Android-App/README.de.md).
Zum Ausprobieren mit Beispieldaten genügt in `Web-App/`
`DEMO_DATABASE_URL=postgres://… npm run demo` (Konten und Passwörter stehen danach auf der
Konsole; Abschnitt „Demo mit Beispieldaten“ im [`Web-App/README.md`](Web-App/README.de.md#demo-mit-beispieldaten)).
Einen Überblick für Prüfende gibt [`docs/PRUEFUNG.md`](docs/PRUEFUNG.md).

Vor einem Pull-Request laufen dieselben Prüfungen wie in der CI:

- **Web-App** (in `Web-App/`): `npm run lint`, `npm run format:check`, `npm run deps`,
  `npm run typecheck`, `npm run typecheck:frontend`, `npm run typecheck:tests` und `npm test`
  mit Test-Datenbank (`TEST_DATABASE_URL`, `REQUIRE_DB=1`).
- **Android-App** (in `Android-App/`): `./gradlew testDebugUnitTest detekt :app:lintRelease
  moduleEdgesCheck koverVerifyApp`.

## Regeln für Code

Die verbindlichen Arbeitsregeln stehen in [`CLAUDE.md`](CLAUDE.md), auf Englisch in
[`docs/CONTRIBUTING-RULES.md`](docs/CONTRIBUTING-RULES.md); kurz:

- **Sprache:** Bezeichner, Kommentare, Testnamen, Datei- und Schemanamen auf Englisch;
  Commit-Nachrichten auf Englisch (seit 23.12.2026; ältere sind deutsch);
  Oberflächentexte auf Deutsch (Schweizer Schreibweise, «»).
- **Kommentare** sagen in zwei bis fünf Zeilen, *warum* der Code so ist; die Geschichte
  einer Änderung gehört in die Commit-Nachricht.
- **Tests** prüfen Verhalten, nicht Quelltext, und nennen im Kopf ihre **Gegenprobe**: was
  absichtlich kaputt gemacht wurde und welcher Test dann rot war (siehe unten).
- **Struktur** prüfen Werkzeuge (Biome mit `Web-App/biome/*.grit`, dependency-cruiser,
  detekt, Lint, `moduleEdgesCheck`); eine neue Regel gehört dorthin.
- Sicherheitsrelevante Entscheide und Restrisiken stehen in
  [`docs/SICHERHEIT.md`](docs/SICHERHEIT.md); eine Änderung daran gehört in denselben
  Pull-Request.

## Gegenproben als Patches

Eine Gegenprobe ist erst belegt, wenn sie als Patch vorliegt und eine Maschine sie rot sieht.
Für beide Apps gilt dieselbe Ablage:

```
test-counterchecks/<Pfad der Testdatei ab Repo-Wurzel>/<Buchstabe>.patch
```

zum Beispiel `test-counterchecks/Web-App/test/security/hsts.test.js/A.patch` oder
`test-counterchecks/Android-App/core-security/src/test/java/…/StrictLockTest.kt/C.patch`. Der
Buchstabe steht im Kopf der Testdatei bei derselben Gegenprobe. Vor dem Diff stehen zwei Felder:

```
Breaks: was der Patch kaputt macht (eine Zeile)
Red: Name des Tests, der rot werden muss (oder ein Teil davon, oder der Text seiner Meldung)
```

`Red:` darf mehrfach stehen. Der Patch ändert nur Code, nie die Testdatei. Erzeugen: die Stelle im
Code kaputt machen, `git diff -- <Codedateien>` unter die beiden Felder schreiben, Code zurücksetzen.

- `node tools/counterchecks/run.js [Pfad …]` wendet jeden gewählten Patch an, führt den Test aus
  (Web: `scripts/test-run.js`, Android: `./gradlew :<modul>:testDebugUnitTest --tests …`), erwartet
  die unter `Red:` genannten Tests rot und stellt den Stand wieder her. Vorher läuft der Test einmal
  ohne Patch und muss grün sein. Ein Patch, der nicht mehr passt, ein Test, der grün bleibt, und ein
  Kompilierfehler (kein Test lief) gelten als nicht belegt. `--app web|android` und `--changed <ref>`
  grenzen die Auswahl ein.
- `node tools/counterchecks/check.js --base <ref>` ist die Regel für Pull-Requests: Jede seit `<ref>`
  neue oder geänderte Testdatei hat mindestens einen Patch (eine Änderung nur an Kommentarzeilen
  zählt nicht, ebenso wenig eine Datei, die nur aus einer im selben Diff geteilten oder umbenannten
  Testdatei stammt; ihr Patchordner wandert mit), jeder Patch hat `Breaks:` und `Red:`, passt noch auf den Baum, und sein Buchstabe
  steht im Testkopf; kein Patch überlebt seine Testdatei.
- `node tools/counterchecks/stale-heads.js` findet Testköpfe, die Code nennen, den es nicht mehr gibt,
  oder eine «Änderung» von `X` zu `X`. Namen aus Bibliotheken stehen in
  `tools/counterchecks/foreign-names.txt`.

Die CI (`.github/workflows/counterchecks.yml`) prüft die Regel bei jedem Pull-Request und führt die
Patches der berührten Tests aus; nachts laufen alle Patches. Der Altbestand ist noch nicht
vollständig abgedeckt: belegt sind zuerst `core-security`, Teile von `core-data-sync` und
`Web-App/test/security`. Wer einen Test anfasst, legt für ihn mindestens einen Patch an.

## Weiteres / More

*English:* [`docs/CONTRIBUTING-RULES.md`](docs/CONTRIBUTING-RULES.md) (rules),
[`docs/CONTRIBUTOR-QUICKSTART.md`](docs/CONTRIBUTOR-QUICKSTART.md) (first green test),
[`docs/CODEBASE-MAP.md`](docs/CODEBASE-MAP.md), [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md),
[`GOVERNANCE.md`](GOVERNANCE.md), [`SUPPORT.md`](SUPPORT.md).
