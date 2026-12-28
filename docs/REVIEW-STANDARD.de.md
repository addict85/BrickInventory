# Prüfstandard

*Deutsch · [English](REVIEW-STANDARD.md)*

Jede vollständige Prüfung dieses Projekts folgt dieser Seite. So lassen sich die Noten zweier Runden
vergleichen. Wo was steht: [REVIEW-GUIDE.md](REVIEW-GUIDE.md) (englisch).

## Schwere und Beleg

| Schwere | Bedeutung | Beispiele |
| --- | --- | --- |
| **Hoch** | Daten, Geld oder Zugang gehen verloren oder liegen offen, eine Hauptaufgabe scheitert, oder alle Nutzer einer Art sind ausgesperrt | der CSV-Import speichert CHF 1299 als 1; der Reiter Teile bricht ab 150 Teilen; die Vorgaben sperren an einem festen Tag jede App aus |
| **Mittel** | Ein normaler Nutzer trifft darauf und wird irregeführt, blockiert oder gebremst, oder die Wartung baut darauf Fehler | nach einer gescheiterten Seite blättert die Liste nie weiter; zwei gleichzeitige Löschungen hinterlassen zwei Einträge im Papierkorb; ein Titel mit Kontrast 1,02:1 |
| **Niedrig** | Echt, aber selten oder leicht zu umgehen | „nach oben“ verdeckt einen Knopf; eine Abfrage dauert 240 statt 30 ms |
| **Nebenpunkt** | Feinschliff | ein ISO-Datum in einer Mail; ein veralteter Kommentar |

| Beleg | Bedeutung | Senkt die Note |
| --- | --- | --- |
| **Nachgestellt** | ausgeführt oder gemessen, mit Schritten | ja |
| **Gelesen** | im Code bis zur Wirkung verfolgt, mit Datei und Zeile | ja |
| **Vermutet** | plausibel, nicht bestätigt | **nein**; bestätigen oder getrennt aufführen |

Eine Ursache ist ein Befund, in einem Bereich gezählt, mit ihrer schwersten Folge.

## Note

Skala 1,0 (beste) bis 6,0 (schlechteste), je Bereich. Niemand wählt eine Note; sie wird aus den
bestätigten Befunden gerechnet, die **am geprüften Commit** offen sind:

```
Note = 1,0 + 0,60 × hoch
           + 0,15 × je mittlerer Befund für die ersten vier, 0,05 × jeder weitere
           + 0,03 × niedrig      (zusammen höchstens 0,15)
           + 0,01 × Nebenpunkt   (zusammen höchstens 0,05)
```

Gerundet auf eine Stelle (0,05 aufwärts), höchstens 6,0. **Kein hoher und höchstens zwei mittlere
Befunde ergeben also immer 1,5 oder besser; mit einem hohen geht das nie.**

Fehlende Belege setzen eine Grenze, denn „nichts gefunden“ sagt wenig, wo nichts lief:

- Die App des Bereichs lief nicht (Architektur: ihre statischen Prüfungen liefen nicht): nicht besser als **1,7**.
- UX ohne aufgezeichneten Test mit Menschen ([Ablauf](USABILITY-TEST.de.md)): nicht besser als **1,5**.
- Open-Source-Projekt mit einer Person und ohne fremde Beiträge: nicht besser als **1,8**.

Eine Gesamtnote gibt es nicht. Kommen in einer Runde Prüfungen dazu, die unten fehlen, gibt es zwei
Noten: aus den aufgeführten Prüfungen (**vergleichbar**) und aus allem (**voll**). Neue Prüfungen kommen
auf die Liste.

## Checkliste

Immer alles, auch was längst behoben ist. Je Punkt: bestanden, Befund oder nicht geprüft (warum).
**(T)** heisst, ein Test deckt es ab: Test laufen lassen, dann einmal von Hand.

**Sicherheit, Web:** fremde Konto-Id auf jeder Route **(T)** · Anfrage während ihrer Vorprüfungen
abbrechen (Upload, Export, Strom), dann das Konto weiter benutzen · alte Sicherung einspielen: bleiben
gesperrte Tokens, Sitzungen und Übernahmen gesperrt? · Anmeldung, Sperre, zweiter Faktor, erneute
Bestätigung, Wiederherstellung **(T)** · Freigabelink: andere Bereiche, Schreiben, nach Widerruf **(T)** ·
böswilliges PDF, Bild, ZIP, CSV · Ziele und Umleitungen nach aussen **(T)** · ein Konto verbraucht
Plätze, Kontingent oder Verbindungen der anderen · **Vorgaben an künftigen Daten (T)** · Geheimnisse in
Protokoll, Image, Sicherung · Prüfung der Abhängigkeiten.

**Sicherheit, Android:** Anmeldung bis Schlüsselbindung mit den **Vorgaben des Servers** · Gerät, das
sich nie binden lässt · Abmelden und Sitzungsende: was bleibt auf dem Gerät? · App-Sperre, PIN,
Zwischenablage, Übersicht · Serverwechsel, neues Zertifikat, stiller Schlüsselwechsel · Gastlink eines
böswilligen Servers · exportierte Komponenten · Lieferkette · Datenschutzerklärung gegen das Verhalten.

**Architektur (beide):** statische Prüfungen grün · drei Schreibwege vom Knopf bis zur Datenbank und
zurück · **gleichzeitiges Löschen und Ändern** desselben Eintrags · Ausfall zwischen zwei Schreibvorgängen ·
Vertrag: eine Änderung, alle erzeugten Dateien · Postausgang: jede Bearbeitung einmal offline · Jobs nach
verlorener Datenbankverbindung · fällige Tage in `compat.json` · Namen, die Fremde falsch lesen · Doku
gegen Code: zehn zufällige Aussagen.

**Performance, Web:** die Messungen unten · Finanzen ein Jahr und maximal mit vorhandenen Preisen · erster
Aufruf nach einer Preisänderung · lange Listen bis zum Ende, auch eigene Teile und Figuren ·
Layoutsprünge · schwere Aufrufe eines Kontos, während ein anderes arbeitet · eine Seite aus dem
Telefon-Budget.

**Performance, Android:** Kaltstart, Blättern, Set öffnen, Suche mit dem grossen Bestand · **stummer
Server** (nimmt an, antwortet nie) mit Bildern im Speicher · Server weg während des Abgleichs · Speicher
mit 20 000 Teilen · was das Baseline-Profil abdeckt.

**UX, Web:** **Ersteinrichtung → erstes Set → Bauliste von Hand (T)** · CSV mit Schweizer Beträgen
(`1'299.00`, `CHF 99.90`, `1.299,00`, negativ, unbekannter Zustand) · **gescheiterte Seite beim
Blättern** · Filter ohne Treffer · offline lesen, suchen, ändern · jeder Dialog mit Tastatur, Escape ·
**alle Designs bei 390 px, hell und dunkel, Kontrast gemessen**, auch was axe als „incomplete“ meldet ·
Schrift 200 % · je ein Bild in vier Sprachen · leere Zustände · Gastansicht.

**UX, Android:** erster Start bis erstes Set · Scan mit gescheiterter Suche · **Filterwahl ohne Sets, dann
Neustart** · Flugmodus und stummer Server · Rückgängig · Währungswechsel mit alten Alarmen · Schrift
200 % in jedem Bereich · Tablet · TalkBack ([Liste](../Android-App/docs/TALKBACK-CHECKLIST.de.md)).

**Open-Source-Projekt:** Schnellstart, Update und „selbst bauen“ genau nach Anleitung · jeder Link und jedes
Versprechen in README, SECURITY, SUPPORT, ROADMAP gegen die Wirklichkeit (Releases, Anhänge,
Einstellungen) · wie die letzten zehn Pull Requests wirklich hereinkamen · erster Beitrag als Neuling ·
Lizenzen und Bedingungen Dritter · veraltete Zahlen.

## Messbedingungen

| | Fester Wert |
| --- | --- |
| Web, Alltag | `npm run loadtest -- --latency --sets 5000 --parts-per-set 20` ([LOADTEST.de.md](../Web-App/docs/ops/LOADTEST.de.md)): 5000 Sets, 100 000 Teile aus Sets, 18 000 von Hand erfasste Teile, Jahre Preisverlauf in der Währung des Kontos |
| Web, grosser Haushalt | dasselbe Skript mit `--sets 3000 --parts-per-set 100 --manual-parts 200 --concurrent`: 300 000 Teile aus Sets, verknüpfte Konten, 50 Nutzer gleichzeitig |
| Web, Browser | der Haushalt aus `npm run seed -- --sets 3000` ([LOADTEST.md](../Web-App/docs/ops/LOADTEST.md)) in Chrome bei 390 px, mit der Drosselung aus `lighthouserc*.json` |
| Android | die Macrobenchmarks (`LargeStockBenchmark`: 20 000 Teile; `StartupBenchmark`; `GalleryScrollBenchmark`) auf einem genannten Gerät oder Emulator |
| Wiederholungen | Web: 20 Aufrufe nach einem zum Aufwärmen, p95; Browser: 5 Läufe, Median; Android: die Durchgänge des Benchmarks, Median und P90 |
| **Zuerst prüfen** | Die Finanzseiten zeigen Marktwerte. Ohne Preise ist jede Finanzzahl wertlos; das hat schon einmal einen hohen Befund verdeckt |
| Befund, wenn | über der Grenze oder mehr als 15 % langsamer als in der letzten Runde bei gleichen Bedingungen |
| Grenzen | Web: [`latency-budget.json`](../Web-App/scripts/ops/latency-budget.json), [`loadtest-budget.json`](../Web-App/scripts/ops/loadtest-budget.json), `lighthouserc*.json`; Android: [`benchmark-gate.json`](../Android-App/baselineprofile/benchmark-gate.json) |

Zu jeder Zahl gehören Rechner, Last und Versionen. Eine Zahl aus anderen Bedingungen wird berichtet,
zählt aber nicht für die Note.

## Regeln für Prüfende

1. Den Code lesen wie zum ersten Mal. Die letzten Befunde erst ansehen, wenn die eigene Liste steht.
2. Auf einer Kopie arbeiten, nichts ändern und jeden Befund erst zu widerlegen versuchen.
3. Je Befund: was für wen schiefgeht, wo, Beleg, Behebung, Aufwand.
4. Danach mit der letzten Runde vergleichen: behoben, offen, zurück, neu. Jede Note, die sich um mehr als
   0,2 bewegt, erklären: Hat sich der Code geändert oder wurde mehr geprüft?
5. **Jeder behobene Befund bekommt einen Test**, der vorher rot war, wenn ein Test ihn zeigen kann.
6. Sagen, was nicht angesehen wurde.

### Bewusst getragen

Das sind keine Befunde, ausser der Grund gilt nicht mehr; dann sagen, warum.

| Entscheid | Grund | Wo |
| --- | --- | --- |
| Oberfläche in JavaScript, ohne Framework | klein, kein Umbaurisiko, typgeprüft über JSDoc | [ADR 0001](../Web-App/docs/adr/0001-frontend-stays-javascript.de.md), [0009](../Web-App/docs/adr/0009-frontend-without-framework.de.md) |
| Eigene Job-Warteschlange | dieselbe Transaktion wie die Daten | [ADR 0008](../Web-App/docs/adr/0008-own-job-queue.de.md) |
| Kein Paging 3 in der App | Listen sortieren und filtern über lokale Daten | [CI.md](../Android-App/docs/CI.md) |
| Kein Play Integrity | würde freie Android-Systeme aussperren | [Sicherheit](SICHERHEIT.md#bekannte-restrisiken) |
| `core-data-remote` enthält auch die Geräteeinstellungen und den Vertrauensspeicher | das Paket `device` hängt nur in einer Richtung an einem einzigen Typ; ein eigenes Modul wäre das 29. und machte rund 24 interne Typen öffentlich | [MODULES.md](../Android-App/docs/MODULES.de.md) |
| Eigene detekt-Regeln in der App | keine Standardregel deckt eine davon ganz ab; die nächsten brauchen Typauflösung, ohne die detekt hier läuft | [CI.md](../Android-App/docs/CI.de.md) |
| Datenschlüssel auf demselben Rechner | schützt Sicherungen; ein zweiter Rechner ist für zu Hause zu viel | ebenda |
| Ein Verwalter kann Konten zurücksetzen | ein Haushalt braucht einen Rückweg; angekündigt und protokolliert | ebenda |
| Eine gestohlene Sitzung kann die Sammlung ändern | nur Dauerhaftes verlangt eine zweite Bestätigung | ebenda |
| Gespeicherte deutsche Werte | Umbenennen bräche Daten und ältere Apps | [ADR 0004](../Web-App/docs/adr/0004-german-names-that-stay.de.md) |

## Ergebnisse

Eine Tabelle für beide Sprachen: [REVIEW-STANDARD.md → Results](REVIEW-STANDARD.md#results).
