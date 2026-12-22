# Mitwirken an BrickInventory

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

Bitte **nicht** als öffentliches Issue melden, sondern wie in [`SECURITY.md`](SECURITY.md)
beschrieben.

## Lokal starten und prüfen

Abschnitt „Entwickeln“ im [`README.md`](README.md), ausführlich in
[`Web-App/README.md`](Web-App/README.md) und [`Android-App/README.md`](Android-App/README.md).
Zum Ausprobieren mit Beispieldaten genügt in `Web-App/`
`DEMO_DATABASE_URL=postgres://… npm run demo` (Konten und Passwörter stehen danach auf der
Konsole; Abschnitt „Demo mit Beispieldaten“ im [`Web-App/README.md`](Web-App/README.md#demo-mit-beispieldaten)).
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
  Commit-Nachrichten und Oberflächentexte auf Deutsch (Schweizer Schreibweise, «»).
- **Kommentare** sagen in zwei bis fünf Zeilen, *warum* der Code so ist; die Geschichte
  einer Änderung gehört in die Commit-Nachricht.
- **Tests** prüfen Verhalten, nicht Quelltext, und nennen im Kopf ihre **Gegenprobe**: was
  absichtlich kaputt gemacht wurde und welcher Test dann rot war.
- **Struktur** prüfen Werkzeuge (Biome mit `Web-App/biome/*.grit`, dependency-cruiser,
  detekt, Lint, `moduleEdgesCheck`); eine neue Regel gehört dorthin.
- Sicherheitsrelevante Entscheide und Restrisiken stehen in
  [`docs/SICHERHEIT.md`](docs/SICHERHEIT.md); eine Änderung daran gehört in denselben
  Pull-Request.

## Weiteres / More

*English:* [`docs/CONTRIBUTING-RULES.md`](docs/CONTRIBUTING-RULES.md) (rules),
[`docs/CONTRIBUTOR-QUICKSTART.md`](docs/CONTRIBUTOR-QUICKSTART.md) (first green test),
[`docs/CODEBASE-MAP.md`](docs/CODEBASE-MAP.md), [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md),
[`GOVERNANCE.md`](GOVERNANCE.md), [`SUPPORT.md`](SUPPORT.md).
