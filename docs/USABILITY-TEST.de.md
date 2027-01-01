# Usability-Test: Protokoll

*Deutsch · [English](USABILITY-TEST.md)*

> **Noch keine Ergebnisse.** Dieser Test wurde noch mit niemandem gemacht. Bis dahin behauptet das Projekt keine Zahlen zur Bedienbarkeit.

Ein moderierter Test mit 3–5 Personen, je 45–60 Minuten. Er prüft, ob Erstnutzende die Kernaufgaben
der Web-App und der Android-App ohne Hilfe lösen, und liefert einen SUS-Wert als Vergleichszahl für
spätere Runden. Barrierefreiheit der App prüft getrennt
[`Android-App/docs/TALKBACK-CHECKLIST.md`](../Android-App/docs/TALKBACK-CHECKLIST.de.md).

## Kurzfassung: 30 Minuten

Genug, um die grossen Probleme zu finden, und um die Grenze aufzuheben, die der
[Prüfstandard](REVIEW-STANDARD.de.md#note) einer Oberfläche setzt, die niemand ausprobiert hat. Eine Person schaut zu,
eine bedient; drei Personen sind besser als eine.

**Vorher (5 Min., einmal):** Demo starten wie unter „Aufbau“; eine CSV mit 10 Sets exportieren (`meine-sets.csv`);
Beobachtungsbogen drucken; Browser als `leer` anmelden. Mailserver, Telefon und Aufnahme braucht es nicht.

| Min. | Schritt |
|---|---|
| 0–3 | Begrüssung. „Wir testen die App, nicht dich. Bitte sag laut, was du denkst.“ Notieren: sammelt? schon so eine App benutzt? Keine Namen. |
| 3–23 | Aufgaben 1 und 2 (Konto `leer`), dann als `demo` anmelden: 3, 4, 7. Jede Karte einmal vorlesen; je höchstens 4 Minuten, dann weiter. |
| 23–27 | Die Person füllt die zehn SUS-Aussagen allein aus. |
| 27–30 | Zwei Fragen: „Was war am schwierigsten?“ „Was hast du erwartet und nicht gefunden?“ |

**Beim Zuschauen:** nicht helfen, nicht erklären, nicht verteidigen. Auf Fragen: „Was würdest du versuchen?“
Notieren: der erste Klick, jeder Umweg und die Wörter der Person.

**Danach (10 Min.):** Ergebnisvorlage unten ausfüllen und jedes Problem mit Schwere 3–4, oder das zweimal vorkam, als
Issue erfassen. Dann den Hinweis oben auf dieser Seite durch Datum, Fassung und Zahl der Personen ersetzen.

## Ziele

1. **Erfolg:** Jede Aufgabe lösen mindestens 4 von 5 Personen (bei 3 Personen: alle) ohne Hilfe.
2. **Zufriedenheit:** SUS im Mittel ≥ 75 (gut), keine Person unter 60.
3. **Befunde:** jedes Problem mit Schweregrad (1 kosmetisch – 4 verhindert die Aufgabe) und Stelle
   in der Oberfläche, damit es sich als Issue erfassen lässt.

## Teilnehmende

- 3–5 Personen, die Klemmbausteine sammeln oder sammeln wollen; mindestens eine ohne Erfahrung mit
  Sammlungs-Apps, mindestens eine über 50 Jahre.
- Keine Mitwirkenden am Projekt, niemand, der die App schon benutzt hat.
- Für Aufgabe 6 ein eigenes Android-Telefon (Android 11 oder neuer) mit der App aus Google Play.
- Einverständnis zur Aufzeichnung (Bildschirm und Ton) schriftlich vor Beginn; Aufnahmen werden
  nach der Auswertung gelöscht.

## Aufbau

**Web-App:** die Demo auf dem Rechner der Moderation ([`docs/PRUEFUNG.md`](PRUEFUNG.md#demo-starten)):

```bash
cd Web-App && npm run build
DEMO_DATABASE_URL=postgres://postgres:demo@127.0.0.1:5432/postgres npm run demo -- --keep
```

- Konto `demo` (300 Sets) für Aufgaben 3, 4, 5 und 7, Konto `leer` für Aufgaben 1 und 2; Passwort
  jeweils `Demo-Passwort-2026`. Der Browser ist vorher angemeldet, die Startseite offen.
- **Vor jeder Person** die Demo neu starten (Ctrl+C, erneut `npm run demo`), damit alle mit
  demselben Stand beginnen.
- **CSV für Aufgabe 2:** einmal vorab im Konto `demo` unter *Mehr → Import und Export* exportieren,
  aus dem ZIP die Set-Datei nehmen und auf 10 Zeilen kürzen; auf den Desktop legen
  (`meine-sets.csv`). Vorab im Konto `leer` ausprobieren, ob der Import ohne Internet durchläuft.
- **Freigabe (Aufgabe 5)** braucht einen Mailserver. Lokal z. B. Mailpit
  (`docker run -d -p 1025:1025 -p 8025:8025 axllent/mailpit`), als `admin` unter
  *Mehr → Server-Verwaltung → E-Mail / SMTP* Host `127.0.0.1`, Port `1025` eintragen.
- **Kopplung (Aufgabe 6)** braucht HTTPS, die App spricht kein http. Dafür die Installation mit
  Compose hinter einem Reverse-Proxy ([`Web-App/README.md`](../Web-App/README.de.md)) im selben WLAN; ohne sie die
  Aufgabe auslassen und im Ergebnis vermerken.
- Bildschirmaufnahme mit Ton, Beobachtungsbogen auf Papier, Stoppuhr.

## Ablauf je Person

| Min. | Schritt |
|---|---|
| 0–5 | Begrüssung, Einverständnis, „Wir testen die App, nicht Sie“, lautes Denken erklären |
| 5–10 | Vorgespräch: Sammelt die Person? Wie verwaltet sie heute ihre Sammlung? |
| 10–45 | Aufgaben 1–7 vorlesen, Karte hinlegen; nicht helfen, nur „Was würden Sie jetzt tun?“ |
| 45–50 | SUS-Fragebogen allein ausfüllen |
| 50–60 | Nachgespräch: Was war am schwierigsten? Was fehlt? |

**Hilfe:** Erst nach 2 Minuten ohne Fortschritt oder auf ausdrückliche Bitte. Jede Hilfe macht die
Aufgabe zu „mit Hilfe gelöst“. Abbruch nach 5 Minuten.

## Aufgaben

Jede Aufgabe steht auf einer eigenen Karte, ohne Begriffe aus der Oberfläche vorwegzunehmen.

| # | Karte (vorlesen) | Erfolg, wenn … | Zielzeit |
|---|---|---|---|
| 1 | **Set erfassen:** „Sie haben gestern das Set 75192-1 für 799 Franken neu gekauft. Tragen Sie es in Ihre Sammlung ein.“ | Set steht in der Sammlung mit Kaufpreis 799 und Zustand neu | 3 min |
| 2 | **CSV importieren:** „Ihre bisherige Liste liegt als Datei *meine-sets.csv* auf dem Desktop. Übernehmen Sie sie.“ | die 10 Sets stehen in der Sammlung; die Person kann sagen, ob alles übernommen wurde | 4 min |
| 3 | **Teile ansehen:** „Wie viele schwarze Teile haben Sie insgesamt, aus Sets und einzeln?“ | Teile-Seite geöffnet, nach Farbe gefiltert oder gruppiert, Zahl genannt | 3 min |
| 4 | **Finanzen lesen:** „Ist Ihre Sammlung heute mehr wert, als Sie bezahlt haben? Um wie viel?“ | Marktwert und Gewinn/Verlust gefunden und richtig gedeutet (Betrag und Prozent) | 2 min |
| 5 | **Freigabe erstellen:** „Zeigen Sie Ihrer Schwester (*schwester@example.ch*) Ihre Sets, aber nicht, was Sie bezahlt haben. Sie soll nichts ändern können.“ | Freigabe mit Ansicht Sets, ohne Kaufpreise, Einladung versandt (in Mailpit sichtbar) | 4 min |
| 6 | **App koppeln:** „Richten Sie die Android-App auf Ihrem Telefon für dieses Konto ein.“ | App zeigt die Sammlung, gekoppelt über den QR-Code (*Mehr → Android-App*) | 5 min |
| 7 | **Set löschen und wiederherstellen:** „Löschen Sie das Set *Bauernhaus*. … Das war ein Versehen – holen Sie es zurück.“ | Set gelöscht, über *Mehr → Papierkorb* wiederhergestellt, wieder in der Sammlung | 3 min |

## Beobachtungsbogen (je Person und Aufgabe)

```
Person: P__   Datum: ________   Moderation: ________   Gerät/Browser: ________

Aufgabe __   Start __:__   Ende __:__   Dauer ___ s
Ergebnis:   [ ] ohne Hilfe   [ ] mit Hilfe   [ ] nicht gelöst   [ ] ausgelassen (Grund: ______)
Fehlklicks / Umwege: ___
Erster Klick: ____________________   richtig? [ ] ja [ ] nein
Zitate (lautes Denken):
  „…“
Probleme (Stelle in der Oberfläche · Beschreibung · Schweregrad 1–4):
  1. ________________________________________ · __
  2. ________________________________________ · __
Einfachheit (Person, 1 sehr schwer – 7 sehr leicht): ___
```

## SUS-Fragebogen

Zustimmung je Aussage von 1 (stimme überhaupt nicht zu) bis 5 (stimme voll zu).

| # | Aussage | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| 1 | Ich denke, dass ich diese App gerne häufig benutzen würde. | | | | | |
| 2 | Ich fand die App unnötig kompliziert. | | | | | |
| 3 | Ich fand die App einfach zu benutzen. | | | | | |
| 4 | Ich glaube, ich würde die Hilfe einer technisch versierten Person brauchen, um die App benutzen zu können. | | | | | |
| 5 | Ich fand, die verschiedenen Funktionen der App waren gut eingebunden. | | | | | |
| 6 | Ich denke, die App enthielt zu viele Ungereimtheiten. | | | | | |
| 7 | Ich kann mir vorstellen, dass die meisten Menschen den Umgang mit der App sehr schnell lernen. | | | | | |
| 8 | Ich fand die App sehr umständlich zu benutzen. | | | | | |
| 9 | Ich fühlte mich bei der Benutzung der App sehr sicher. | | | | | |
| 10 | Ich musste eine Menge lernen, bevor ich anfangen konnte, mit der App zu arbeiten. | | | | | |

**Auswertung:** ungerade Aussagen: Wert − 1; gerade Aussagen: 5 − Wert; Summe × 2,5 = SUS (0–100).
Richtwerte: ≥ 68 durchschnittlich, ≥ 75 gut, ≥ 85 ausgezeichnet.

## Ergebnisse (Vorlage)

**Durchführung:** Datum ______, Fassung (Commit) ______, Moderation ______, Protokoll ______.

| Aufgabe | P1 | P2 | P3 | P4 | P5 | Erfolg ohne Hilfe | Mittlere Dauer | Ziel erreicht |
|---|---|---|---|---|---|---|---|---|
| 1 Set erfassen | | | | | | _/5 | _ s | |
| 2 CSV importieren | | | | | | _/5 | _ s | |
| 3 Teile ansehen | | | | | | _/5 | _ s | |
| 4 Finanzen lesen | | | | | | _/5 | _ s | |
| 5 Freigabe erstellen | | | | | | _/5 | _ s | |
| 6 App koppeln | | | | | | _/5 | _ s | |
| 7 Löschen/Wiederherstellen | | | | | | _/5 | _ s | |

Eintrag je Zelle: ✓ ohne Hilfe · H mit Hilfe · ✗ nicht gelöst · – ausgelassen.

| Person | SUS | Profil (kurz) |
|---|---|---|
| P1 | | |
| P2 | | |
| P3 | | |
| P4 | | |
| P5 | | |
| **Mittel** | | |

| # | Befund | Aufgabe | Personen | Schweregrad | Vorschlag | Issue |
|---|---|---|---|---|---|---|
| 1 | | | _/5 | | | |

Befunde mit Schweregrad 3–4 oder bei mindestens zwei Personen werden vor der nächsten Fassung
behoben; die nächste Runde wiederholt dieselben Aufgaben, damit die Zahlen vergleichbar bleiben.
