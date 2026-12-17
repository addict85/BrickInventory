# Lasttest (`npm run loadtest`)

`scripts/ops/loadtest.js` füllt eine **leere** Test-Datenbank mit einer Sammlung
realistischer Grösse (800 Sets, 60 000 Teile, 3200 Figuren, 36 000 Preisverlaufs-Zeilen)
und misst die Endpunkte, die eine Sitzung wirklich berührt:

```sh
npm run build
TEST_DATABASE_URL=postgres://…/lasttest npm run loadtest -- --users 20 --dauer 10
```

Die Ausgabe hat drei Teile:

1. **alone**: Median aus fünf Aufrufen ohne Nebenlast.
2. **Database cost per request**: SQL-Anweisungen und aus dem Pool genommene
   Verbindungen je Anfrage (Mittel aus fünf). Diese Zahl hängt nicht von der Maschine ab
   und ist der verlässliche Vergleich zwischen zwei Ständen.
3. **p50/p95/max** unter `--users` gleichzeitigen Nutzern.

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

Eine Schwelle in der CI gibt es nicht: Kein Workflow führt den Lasttest aus, und die
Zeiten auf geteilten Läufern streuen wie oben. `test/ops/loadtest-script-db.test.js` prüft
nur, dass das Skript durchläuft und die Kosten je Anfrage ausgibt.
