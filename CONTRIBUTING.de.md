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

Die Prüfung `Sign-off (DCO)` sucht diese Zeile auf jedem Commit eines Pull-Requests **aus einem
Fork**. Sie prüft nur, ob die Zeile da ist und die Adresse des Autors trägt; ob die Aussage stimmt,
kann sie nicht prüfen. Zweige dieses Repositorys selbst prüft sie nicht: Sie kommen vom Betreuer, der
mit dem Merge für ihren Inhalt einsteht.

Mit KI-Werkzeugen erzeugter Code ist erlaubt. Mit dem Sign-off bestätigst du, dass du ihn gelesen hast
und einreichen darfst. Wie dieses Projekt selbst KI einsetzt:
[`GOVERNANCE.md`](GOVERNANCE.md#ai-generated-code) (englisch).

Die Play-Fassung der App bindet proprietäre Google-Bibliotheken ein. Eine zusätzliche Erlaubnis dafür
nach Abschnitt 7 der AGPL ist **vorgeschlagen, nicht in Kraft**:
[`docs/PROPOSAL-AGPL-SECTION-7.md`](docs/PROPOSAL-AGPL-SECTION-7.md) (englisch).

## Sicherheitslücken

Bitte **nicht** als öffentliches Issue melden, sondern wie in [`SECURITY.md`](SECURITY.de.md)
beschrieben.

## Lokal starten und prüfen

Abschnitt „Entwickeln“ im [`README.md`](README.de.md), ausführlich in
[`Web-App/README.md`](Web-App/README.de.md) und [`Android-App/README.md`](Android-App/README.de.md).
Zum Ausprobieren mit Beispieldaten genügt in `Web-App/`
`DEMO_DATABASE_URL=postgres://… npm run demo` (Konten und Passwörter stehen danach auf der
Konsole; Abschnitt „Demo mit Beispieldaten“ im [`Web-App/README.md`](Web-App/README.de.md#demo-mit-beispieldaten)).

## Regeln

Alle Regeln stehen in einer Datei, auf Englisch:
[`docs/CONTRIBUTING-RULES.md`](docs/CONTRIBUTING-RULES.md). Für einen ersten Pull-Request brauchst du
die Änderung, einen Test, der sie ausführt, die Prüfungen der berührten App
([Befehle](docs/CONTRIBUTING-RULES.md#before-you-push)) und `git commit -s`. Patches zu Gegenproben
und fehlende Übersetzungen ergänzt ein Betreuer, wenn du sie weglässt.

## Weiteres / More

*English:* [`docs/CONTRIBUTOR-QUICKSTART.md`](docs/CONTRIBUTOR-QUICKSTART.md) (first green test),
[`docs/CODEBASE-MAP.md`](docs/CODEBASE-MAP.md), [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md),
[`GOVERNANCE.md`](GOVERNANCE.md), [`SUPPORT.md`](SUPPORT.md).
