# Lasttest (`npm run loadtest`)

*Deutsch · [English](LOADTEST.md)*

`scripts/ops/loadtest.js` füllt eine **leere** Test-Datenbank mit einem Haushalt
realistischer Grösse (`scripts/ops/household-seed.js`: 800 Sets, 60 000 Teile, 400 lose Teile, 300 lose Figuren, zwei
verknüpfte Konten und ein fremdes, Marktpreise in der Währung der Konten mit 900 Tagen Verlauf)
und misst die Endpunkte, die eine Sitzung wirklich berührt:

```sh
npm run build
TEST_DATABASE_URL=postgres://…/lasttest npm run loadtest -- --users 20 --duration 10 [--budget]
```

Die Ausgabe hat drei Teile:

1. **alone**: Median aus fünf Aufrufen ohne Nebenlast.
2. **Database cost per request**: SQL-Anweisungen und aus dem Pool genommene
   Verbindungen je Anfrage (Mittel aus fünf). Diese Zahl hängt nicht von der Maschine ab
   und ist der verlässliche Vergleich zwischen zwei Ständen. Mit `--budget` vergleicht das
   Skript sie mit `scripts/ops/loadtest-budget.json` und endet über dem Budget mit Code 1.
3. **p50/p95/max** unter `--users` gleichzeitigen Nutzern. Alle teilen sich ein Konto; darum wächst
   dessen Warteraum für Finanzantworten mit `--users`, gerechnet werden wie im Betrieb zwei zugleich.

Nach dem Befüllen baut das Skript die Teilezusammenfassung so, wie es der Job
`parts_summary` tut; Teile-Statistik und Teile-Liste lesen dann wie in einem echten Haushalt.

Die Adresse in `TEST_DATABASE_URL` gehört einem **Superuser**: Er leert die Datenbank, legt die Rollen aus
[`postgres/app-role.sh`](../../postgres/app-role.sh) unter eigenen Namen an (`loadtest_<datenbank>_…`, am
Schluss entfernt), lässt die Migrationsrolle das Schema bauen und füllt die Zeilen ein. Alles Gemessene läuft
wie der Webprozess im Betrieb (`brickinventory_app`, daneben `brickinventory_system_web`); Zeilenschutz und
Kontonachweis stecken damit in jeder Zahl. Der Katalogimport läuft mit den Jobs-Rollen. Umgeht die
gemessene Rolle den Zeilenschutz, bricht das Skript ab. **Vor dem 26.12.2026 mass das Skript als
Superuser**, an allen Regeln vorbei: Die Tabellen weiter unten stammen aus dieser Zeit und liegen um
die Kosten der Regeln zu tief.

Hat der Haushalt keine Marktpreise, bricht das Skript ab: Die Finanz-Endpunkte rechneten sonst mit nichts.

## Derselbe Haushalt zum Ansehen (`npm run seed`)

```sh
npm run build
TEST_DATABASE_URL=postgres://…/seed npm run seed -- --sets 3000 --out /tmp/seed
PORT=3000 node --env-file=/tmp/seed/web.env dist/server.js
```

`scripts/ops/seed.js` **leert** die Datenbank, füllt sie mit dem Haushalt des Lasttests und schreibt `web.env` und
`jobs.env` für einen Server mit den eigenen Rollen der Anwendung. Die Adresse gehört einem Superuser. Das Skript
nennt am Schluss die Konten und ihr Passwort. Jeder Wert folgt aus der Nummer seiner Zeile, jeder Lauf enthält also
dieselbe Sammlung; nur die Daten wandern mit dem Tag.

| Parameter | Vorgabe | Bedeutung |
|---|---:|---|
| `--sets` | 800 | Sets des Hauptkontos; Partner ein Fünftel, Kind ein Zehntel, das fremde Konto ein Viertel davon |
| `--parts-per-set` | 75 | Teilesorten je Set |
| `--manual-parts` | 400 | lose Teile mit je einem Kauf |
| `--manual-figs` | 300 | lose Minifiguren mit je einem Kauf |
| `--history-days` | 900 | Alter des Preisverlaufs |
| `--daily-history` | aus | ein Preis für jeden Tag statt eines pro Woche nach 90 Tagen |
| `--out` | `brickinventory-seed` im Temp-Ordner | Ordner für `web.env` und `jobs.env` |

## Latenzbudget (`--latency`)

```sh
npm run build
TEST_DATABASE_URL=postgres://…/lasttest npm run loadtest -- --sets 5000 --parts-per-set 20 --latency
```

füllt eine grosse Sammlung (5000 Sets, 100 000 Setteile, 18 000 manuelle Teile mit Käufen,
Marktpreise und 900 Tage Verlauf), erhebt danach die Statistik (`ANALYZE`) und misst je Endpunkt das p95 aus `runs`
aufeinanderfolgenden Aufrufen nach einem Aufwärmaufruf: Galerie, Galerie nach Wert (erste und
tiefe Seite) und nach Kaufpreis, Set-Detail und seine Teile, eigene Teile, GuV, Finanzübersicht und Datenexport. Über einem Wert aus
`scripts/ops/latency-budget.json` endet das Skript mit Code 1; der Lauf unter gleichzeitigen
Nutzern entfällt dann. Die CI startet ihn in `web-ci.yml` (Job `perf-budget`). Die Werte haben
Spielraum für einen geteilten Runner; gesenkt wird, sobald die Läufe es zeigen.

- **Statistik und Aufräumen:** Das Befüllen endet mit `VACUUM (ANALYZE)`. Ohne die Statistik hing die
  Wertsortierung der Galerie davon ab, ob autovacuum die frisch befüllten Tabellen schon gesehen hatte
  (500–850 ms statt 50 ms); ohne das Aufräumen arbeitete autovacuum sie während der Messung durch.
- **Export:** Ein Endpunkt kann in `latency-budget.json` ein eigenes `runs` haben. Der Export ist
  ein Jobstart, und ein Konto darf 20 Jobs in fünf Minuten starten (`JOB_BUDGET`,
  `src/http/apiThrottle.ts`); er misst darum zehn Aufrufe statt zwanzig. Die Bremse bleibt.

Ausserhalb des Latenzlaufs legt das Skript 400 manuelle Teile an: genug, dass eine Abfrage je Teil
im Leistungsbudget auffällt.

### Messung 27.12.2026 (die erste mit Marktpreisen)

Bis zu diesem Tag schrieb das Skript seine Preise in EUR, die Konten rechnen aber in CHF: Jede Finanzzahl davor ist die
einer Sammlung **ohne** Marktpreise und Verlauf. Nun schreibt es die Währung der Konten, 900 Tage Verlauf und einen
Haushalt aus drei Konten und prüft das. PostgreSQL 16, vier geteilte Kerne mit Last um 20 (daneben andere Läufe), p95
aus 20 Aufrufen, alle Spalten mit den neuen Daten:

| Endpunkt | Budget | vorher | Anweisungen überarbeitet | mit `price_curves` |
|---|---:|---:|---:|---:|
| GuV | 1500 | 934 | 1090–1183 | 867–890 |
| Finanzübersicht | 2000 | 6792 | 3245–3702 | 1105–1362 |
| Finanzübersicht mit Teilen und Figuren | 2000 | 8577 | 3702–3967 | 1470–1477 |
| Wertkurve | 1000 | 56 804 | 1634–2167 | 466–575 |

Die letzte Spalte stammt aus zwei Läufen bei einer Last von 7 und 17. Die Budgets lassen darüber mindestens ein Drittel Luft: Sie
halten auf einem beschäftigten Runner und werden trotzdem lange vor dem Stand der Spalte daneben rot. Mit 3000 Sets
braucht eine einzelne Übersicht bestenfalls 0,6–0,8 s und im Median 0,7–1,0 s, mit Teilen und Figuren 0,8–1,1 und
1,0–1,6 s; auf einer Maschine ohne andere Läufe wurde nicht gemessen. Der Rest ist die Bewertung von 18 000 losen
Teilen, davon rund 0,55 s in Node.

**Wo die Zeit blieb (3000 Sets, eine Anfrage, 2,2 s):** der letzte Preis jedes Monats 1,2 s, die letzte Woche für die
Veränderung zum Vortag 0,3 s, lose Teile mit Käufen und Preisen 0,2 s, Node 0,5 s. `price_curves` (Migration 0314) hält
bereit, was eine Kurve von jedem Verlauf braucht, nachgeführt von Triggern: Aus beiden Abfragen wurde eine von 0,1 s.

Die ersten zwei Spalten nach Anweisungen, auf 1,7 Millionen Set-, 400 000 Teile- und 120 000 Figurenpreisen:

| Anweisung | vorher | nachher |
|---|---:|---:|
| Kurve nach Monaten, ein Jahr | 4,8–6,5 s | 1,1–1,6 s |
| Kurve nach Monaten, alles | 7,7–9,0 s | 2,0–2,8 s |
| Erster erfasster Preis von 5000 Sets | 1,6–2,7 s | 0,2–0,4 s |
| Teileliste eines Haushalts (145 000 Zeilen der Zusammenfassung), Seite und Anzahl | 450 ms | 130 ms |

Mit `--concurrent` (50 Nutzer, Haushalt aus drei Konten mit 800 Sets, zwei Läufe, Last 11 bis 19) lag das p95 der Listen
bei 96–210 ms: die Teileliste, die drei Konten zusammenfasst, bei 176 und 210 ms, jede andere bei höchstens 167 ms. Darum
liegt die Grenze bei 250 ms, vor dem Haushalt und seinen Preisen bei 150. Während des Katalogimports waren es bis 230 ms.

Die Zeit hängt kaum noch von der Länge des Verlaufs ab. Alter und neuer Code gaben auf diesen Daten dieselben Antworten,
für jeden Zeitraum der Übersicht mit Teilen und Figuren und für die Teileliste in jeder Reihenfolge, mit jedem Filter
und mit Cursor.

### Messung 26.12.2026 (mit der Rolle der App)

Erste Messung mit Zeilenschutz, vor und nach der Leistungsrunde dieses Tages. Vier geteilte Kerne, daneben
andere Läufe, p95 aus 20 Aufrufen:

| Endpunkt | Budget | vorher | nachher |
|---|---:|---:|---:|
| Galerie (Seite 1) | 500 | 99 | 94 |
| Galerie nach Wert (Seite 1) | 700 | 68 | 77 |
| Galerie nach Wert (Seite 40) | 700 | 80 | 72 |
| Galerie nach Kaufpreis (Seite 1) | 250 | 269 | 85 |
| Set-Detail | 300 | 31 | 25 |
| Teile eines Sets | 300 | 146 | 70 |
| Eigene Teile (Seite 1 von 18 000) | 300 | 1026 | 77 |
| GuV | 1500 | 681 | 683 |
| Finanzübersicht | 2000 | 600 | 653 |
| Finanzübersicht mit Teilen und Figuren | 2000 | 983 | 841 |
| Wertkurve | 500 | 53 | 23 |
| Datenexport (ZIP) | 5000 | 206 | 260 |

Mit `--concurrent` (50 Nutzer, Last 12): Listen p95 81–115 ms mit der Rolle der App, 54–89 ms als Superuser;
die Differenz fehlte in den alten Zahlen.

### Messung 20.12.2026 (perf-budget, PR #204)

Vorher rot: GuV und Finanzübersicht lasen die BrickLink-Farbtabelle (`rb_colors`) einmal je
manuellem Teil, weil eine leere Tabelle über Anfragen hinweg nicht gemerkt wird (21 600 gleiche
Abfragen, 1,2 s je Anfrage). Jetzt liest eine Teilebewertung sie einmal (`blColorResolver`,
`src/finances/calculation/blLookup.ts`). Lokal, vier geteilte Kerne, p95 aus 20 Aufrufen:

| Endpunkt | Budget | vorher | nachher |
|---|---:|---:|---:|
| Galerie (Seite 1) | 500 | 71 | 63–82 |
| Galerie nach Wert (Seite 1) | 700 | 881 | 50–53 |
| Galerie nach Wert (Seite 40) | 700 | 72 | 61–72 |
| GuV | 1500 | 2866 | 454–498 |
| Finanzübersicht | 2000 | 2919 | 469–521 |
| Datenexport (ZIP) | 5000 | HTTP 429 | 164–167 |

Eine gespeicherte Bewertung der Teile und Figuren (wie `set_valuation`) ist danach nicht nötig: Die
übrige Zeit teilen sich SQL (rund 250 ms, davon 120 ms die Liste der manuellen Teile) und das
Zusammenstellen der 2-MB-Antwort. Sie hinge zudem an der Uhr (Cache-Dauer, fehlende Preise melden).

## Leistungsbudget (seit 18.12.2026)

`test/ops/loadtest-script-db.test.js` startet das Skript mit `--budget` (20 Sets, 60 Nutzer,
eine Sekunde). Rot wird der Test, wenn ein Endpunkt mehr Anweisungen oder Verbindungen je
Anfrage braucht, als `loadtest-budget.json` erlaubt, oder ein Endpunkt dort fehlt. Die Zahlen
hängen nicht von der Grösse der Sammlung ab (die Abfragen sind gebündelt), darum genügen 20 Sets.

Seit dem 27.12.2026 ist das gemessene Konto das Hauptkonto eines Haushalts aus drei Konten; das kostet bis zu zwei
Anweisungen mehr (die Aktualität der Teilezusammenfassung wird je Konto gefragt), und die Übersicht liest eine zweite
Kurve für die Änderung seit gestern, weil es nun einen Verlauf gibt. Seit dem 20.12.2026 legt der Lauf manuelle Teile an; GuV und Finanzübersicht zählen damit 30
Anweisungen (Budget 32). Ohne die manuellen Teile fiel nicht auf, dass sie je Teil eine Abfrage
stellten.

Die Budgets zählen den Eingang mit: Sitzung, Passwortwechsel, zweiter Faktor und Drossel nehmen
vor jeder Route vier Verbindungen und rund zwölf Anweisungen. Jede Route liest in **einer**
Transaktion, also ist das Verbindungsbudget überall 5. Ein Budget wird gesenkt, sobald eine
Änderung billiger macht; erhöht nur mit Begründung in der Commit-Nachricht.

## Runde 18.12.2026: Finanzen und Teile in einer Transaktion

Umgestellt auf `readsTogether()`/`readTogether()` (`src/infra/area.ts`):
Bewertung Sets, Teile- und Figurenbewertung, GuV, Finanzübersicht, Teile-Liste,
Teile-Statistik, Teilefarben und -kategorien.

Was dafür nötig war:

- **BrickLink-Nummern** (`src/finances/calculation/blLookup.ts`): Die Merktabelle hielt den
  Lader des ersten Aufrufers fest; der Lader kommt jetzt mit jedem Aufruf.
- **Fehlende Preise melden** läuft in der Transaktion hinter einem Savepoint; GuV und
  Übersicht bewerten Teile und Figuren nacheinander.
- **Teile-Liste**: Die Prüfung auf fehlende BrickLink-Nummern lief nach jeder Seite über eine
  eigene Verbindung; jetzt in der Transaktion und je Sicht höchstens alle fünf Minuten. Das
  Nachladen übers Netz und die Rückfallquelle eines Sets laufen nach dem COMMIT.
- **Teilezusammenfassung**: Der Neuaufbau ist ein Job (`parts_summary`, einer je Konto) und
  schreibt nur geänderte Gruppen; kein `ANALYZE` mehr, dafür eigene autovacuum-Schwellen
  (Migration 0197).

Weniger Anweisungen in der Transaktion:

- Kontowert und globaler Rückfall in einer Abfrage; die Bewertung liest Währung,
  Preisführer, Sprache und Cache-Dauer zusammen, GuV Währung und Cache-Dauer.
- Unter- und Hauptkonten des Haushalts in einer Abfrage.
- GuV: Preis jetzt und erster Preis aus dem Verlauf in einer Abfrage.

Gemessen am 19.12.2026 mit `--users 20 --duration 10` (800 Sets, Eingang eingerechnet). Das
Budget in `loadtest-budget.json` liegt zwei Anweisungen darüber. Die Bewertung ist zwei teurer als
geschätzt: Die Meldung fehlender Preise kam in der Transaktion vorher nie an (Systemrahmen der
Warteschlange); jetzt legt sie den Job des Kontos hinter ihrem Savepoint an.

| Endpunkt | Anweisungen 17.12. | 19.12. | Budget | Verbindungen 17.12. | 19.12. |
|---|---:|---:|---:|---:|---:|
| Galerie (Seite 1) | 29 | 26 | 28 | 5 | 5 |
| Galerie (Seite 5) | 28 | 25 | 27 | 5 | 5 |
| Minifiguren | 21 | 20 | 22 | 5 | 5 |
| Teile-Liste | 32 | 20 | 22 | 8 | 5 |
| Teile-Suche | – | 20 | 22 | – | 5 |
| Teile-Statistik | 38 | 22 | 24 | 10 | 5 |
| Bewertung Sets | 78 | 27 | 29 | 18 | 5 |
| GuV | 82 | 23 | 25 | 18 | 5 |
| Finanzübersicht | 82 | 23 | 25 | 18 | 5 |

Antwortzeiten derselben Messung (ms; geteilte Maschine, nur ein Anhalt):

| Endpunkt | alone | p50 | p95 |
|---|---:|---:|---:|
| Galerie (Seite 1) | 32 | 370 | 599 |
| Galerie (Seite 5) | 26 | 387 | 666 |
| Minifiguren | 54 | 431 | 534 |
| Teile-Liste | 265 | 888 | 1114 |
| Teile-Suche | 265 | 853 | 1168 |
| Teile-Statistik | 77 | 448 | 669 |
| Bewertung Sets | 58 | 896 | 1459 |
| GuV | 59 | 708 | 1242 |
| Finanzübersicht | 42 | 405 | 511 |

Weitere Änderungen derselben Runde, die die Zeiten unter Last betreffen, nicht die Anweisungen:

- **Setliste**: Eine Sortierung nach eigenen Spalten (Datum, Name, Nummer, Jahr, Menge) wählt erst
  die Seite und summiert nur deren Käufe (`LATERAL`); vorher wurden die Käufe aller Sets
  zusammengefasst und dann geschnitten. Zusätzlich Keyset-Seiten (`cursor`, `next_cursor`) in der
  Ordnung des Datums: eine tiefe Seite kostet so viel wie die erste.
- **CSV-Import und Gutschein-PDF** parsen bzw. entpacken, ohne den Event-Loop festzuhalten;
  die Stichproben-Vertragsprüfung überspringt Antworten über 256 K Zeichen.
- **Kompression** macht hinter Caddy der Proxy (`encode zstd gzip`), nicht mehr die App;
  statische Dateien mit Inhalts-Hash in der Adresse sind ein Jahr `immutable`.

Der Lasttest spricht die App direkt an, ohne Caddy: Er misst also die App ohne Kompression nur,
wenn er `X-Proxy-Encodes: 1` mitschickt. Das tut er nicht; seine Zeiten bleiben mit den früheren
vergleichbar.

## Messung 17.12.2026 (Runde Performance)

Vorher: Stand `14971db0`. Nachher: mit der Prüffunktion `assert_context_unchanged`
(Migration 0167) statt des DO-Blocks, den Lesepfaden Setliste und Figurenliste in einer
Transaktion (`readTogether`, `src/infra/area.ts`) und der Wertsortierung, die nur noch
die Zeilen der Seite liest.

### Datenbankkosten je Anfrage

| Endpunkt | Anweisungen vorher | nachher | Verbindungen vorher | nachher |
|---|---:|---:|---:|---:|
| Galerie (Seite 1) | 67 | 29 | 15 | 5 |
| Galerie (Seite 5) | 62 | 28 | 14 | 5 |
| Minifiguren | 27 | 21 | 7 | 5 |
| Teile-Liste | 32 | 32 | 8 | 8 |
| Teile-Statistik | 38 | 38 | 10 | 10 |
| Bewertung Sets | 78 | 78 | 18 | 18 |
| GuV | 82 | 82 | 18 | 18 |
| Finanzübersicht | 82 | 82 | 18 | 18 |

Die fünf Verbindungen der Galerie, die bleiben, nehmen die Schritte vor der Route; die
Liste selbst liest über eine (Test `set-list-value-sort-db`).

Finanzen und Teile laufen weiterhin je Abfrage: Die Finanzrechnung ruft Dienste, die nicht
über die Transaktion neu gebaut werden (BrickLink-Nummern), und die Teileliste stösst im
Hintergrund den Neuaufbau der Zusammenfassung an. In einer Transaktion bricht beides mit
`UnboundQuery` bzw. nach dem COMMIT ab.

### Antwortzeiten (ms)

Gemessen auf einer geteilten Maschine mit Lastmittel 18–25 (parallel liefen andere
Testläufe). Vorher und nachher wechselten sich zweimal ab; die Tabelle zeigt das zweite
Paar. Die Streuung zwischen zwei Läufen desselben Stands ist grösser als der Unterschied
der Stände; die Zeiten sind darum nur ein Anhalt, die Datenbankkosten oben der Beleg.

| Endpunkt | alone vorher | nachher | p50 vorher | nachher | p95 vorher | nachher |
|---|---:|---:|---:|---:|---:|---:|
| Galerie (Seite 1) | 162 | 126 | 600 | 611 | 948 | 824 |
| Galerie (Seite 5) | 146 | 138 | 699 | 578 | 912 | 757 |
| Minifiguren | 48 | 48 | 445 | 503 | 723 | 896 |
| Teile-Liste | 2227 | 1750 | 907 | 1167 | 1165 | 6019 |
| Finanzübersicht | 93 | 60 | 549 | 523 | 815 | 1275 |

Für die Zeiten gibt es keine Schwelle in der CI: Sie streuen auf geteilten Läufern wie oben.
Die Datenbankkosten je Anfrage dagegen prüft seit dem 18.12.2026 das Leistungsbudget (oben).
