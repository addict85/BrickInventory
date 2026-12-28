# TalkBack-Prüfung am Gerät

*Deutsch · [English](TALKBACK-CHECKLIST.md)*

> **Noch keine Ergebnisse.** Niemand ist diese Liste bisher auf einem Gerät durchgegangen; die Tabelle am Ende ist leer.

Die automatischen Prüfungen (Accessibility Test Framework in den Robolectric-Tests, Lint) finden fehlende
Beschriftungen, zu kleine Tippziele und schwachen Kontrast. Ob sich die App mit TalkBack *bedienen* lässt –
Reihenfolge, Ansagen, Rückmeldungen –, zeigt nur ein Durchgang am Gerät. Diese Liste führt durch die
Hauptabläufe; die Ergebnisse kommen in die Tabelle am Ende.

Die erwarteten Ansagen sind sinngemäss: TalkBack ergänzt je nach Version Rolle («Schaltfläche»,
«Bearbeitungsfeld»), Zustand («ausgewählt», «aus») und Hinweise («Zum Aktivieren doppelt tippen»).
Geprüft wird, dass der **Inhalt** stimmt, nicht der genaue Wortlaut.

## Kurzfassung: 30 Minuten

Der Weg eines normalen Tages, in dieser Reihenfolge. Je Zeile: geht / geht mit Mühe / geht nicht.

| Min. | Schritte | Die Frage |
| --- | --- | --- |
| 0–5 | Vorbereitung 1, 3, 4 | |
| 5–10 | 1.1, 1.5–1.9 | Kannst du dich anmelden, ohne hinzusehen? |
| 10–15 | 2.1–2.3, 2.5 | Findest du ein Set über den Namen? |
| 15–20 | 3.1, 3.4–3.6 | Kannst du eine Anzahl ändern, löschen und **„Rückgängig“ rechtzeitig erreichen**? |
| 20–25 | 4.1, 4.2, 4.5 | Kannst du ein Set hinzufügen und hörst du, dass es geklappt hat? |
| 25–30 | 5.2, 5.4, 6.1, 6.2 | Verstehst du ein Teil und den Wert der Sammlung? |

Einen der Wege mit dunklem Bildschirm gehen (TalkBack-Einstellung zum Ausblenden des Bildschirms). Das Ergebnis in die
Tabelle am Ende eintragen, in der Spalte der App-Fassung mit dem Zusatz „kurz“.

## Vorbereitung

1. Gerät mit Android 13 oder neuer, Sprache *Deutsch (Schweiz)*, Schriftgrösse Standard. Ein zweiter Durchgang
   mit grösster Schrift ist erwünscht (Spalte «Grosse Schrift»).
2. Testserver mit einem Konto, das mindestens fünf Sets, einige Teile und Minifiguren, einen Gutschein mit PIN
   und eine aktive Freigabe hat (z. B. das Beispielkonto aus `Web-App/scripts/ops/profile-account.js`).
3. App frisch installieren (Release- oder `benchmarkRelease`-Build), noch nicht anmelden.
4. *Einstellungen → Bedienungshilfen → TalkBack* einschalten. Gesten: nach rechts/links wischen = nächstes/voriges
   Element, doppelt tippen = aktivieren, mit zwei Fingern wischen = rollen, *Wischen nach unten, dann links* = zurück.
5. Optional: *TalkBack-Einstellungen → Erweitert → Entwicklereinstellungen → Sprachausgabe anzeigen*, dann lässt
   sich jede Ansage nachlesen und in die Tabelle kopieren.

## 1. Anmeldung

| Schritt | Aktion | Erwartete Ansage / Verhalten |
| --- | --- | --- |
| 1.1 | App öffnen | Fokus auf dem Titel «Server-Einrichtung» (Überschrift) |
| 1.2 | Weiterwischen | «QR-Code scannen, Schaltfläche», danach der Hinweis, wo die Web-App den Code zeigt |
| 1.3 | Zu «Adresse» wischen, doppelt tippen, Adresse diktieren oder tippen | «Adresse, Bearbeitungsfeld», danach der Hilfetext mit Beispieladresse |
| 1.4 | Falsche Adresse eingeben, «Weiter» | Die Fehlermeldung («Adresse nicht gefunden …» bzw. «Unter dieser Adresse läuft kein BrickInventory Manager.») wird **ohne Fokuswechsel** angesagt |
| 1.5 | Richtige Adresse, «Weiter» | Fokus auf «Bei deinem Server anmelden» (Überschrift) |
| 1.6 | Benutzername und Passwort | «Benutzername oder E-Mail, Bearbeitungsfeld»; «Passwort, Bearbeitungsfeld»; das Passwort wird nicht vorgelesen |
| 1.7 | Auf das Augen-Symbol wischen | «Passwort anzeigen, Schaltfläche»; nach Doppeltippen «Passwort verbergen» |
| 1.8 | Falsches Passwort, «Anmelden» | «Benutzername, Passwort oder Code falsch.» wird angesagt |
| 1.9 | Richtiges Passwort, «Anmelden» | Nach dem Laden Fokus in der Sammlung; ein allfälliger Hinweis zur App-Sperre wird vorgelesen und lässt sich schliessen |

## 2. Galerie (Sammlung)

| Schritt | Aktion | Erwartete Ansage / Verhalten |
| --- | --- | --- |
| 2.1 | Untere Leiste abwischen | Jeder Reiter mit Namen und Zustand: «Sammlung, ausgewählt», «Finanzen», «Katalog», «Merkliste», «Mehr» |
| 2.2 | Suchfeld | «Suchen…, Bearbeitungsfeld»; nach Eingabe erscheint «Suche leeren, Schaltfläche» |
| 2.3 | Eine Set-Kachel | **Ein** Fokus pro Kachel mit Name, «Set 10305», Jahr, Anzahl Teile, Anzahl in der Sammlung und Wert – nicht jedes Feld einzeln |
| 2.4 | Mit zwei Fingern rollen | Liste rollt, TalkBack sagt die Position an; keine Kachel wird übersprungen |
| 2.5 | Suche ohne Treffer | «Keine Treffer für «…»» wird angesagt |
| 2.6 | Ohne Netz (Flugmodus) eine Änderung machen | Die Kachel sagt «Änderung wartet auf die Verbindung» |

## 3. Set-Detail

| Schritt | Aktion | Erwartete Ansage / Verhalten |
| --- | --- | --- |
| 3.1 | Kachel doppelt tippen | Fokus auf dem Set-Namen (Überschrift); «Zurück»-Schaltfläche ist beschriftet |
| 3.2 | Bild | «Bild vergrössern, Schaltfläche» |
| 3.3 | Menü oben rechts | «Weitere Aktionen für <Set>, Schaltfläche»; die Einträge des Menüs sind einzeln erreichbar |
| 3.4 | Anzahl ändern | «Anzahl erhöhen» / «Anzahl verringern»; der neue Wert wird angesagt |
| 3.5 | Set löschen | «<Set> löschen»; danach Snackbar mit «Rückgängig», die TalkBack vorliest und die lange genug stehen bleibt, um sie zu erreichen |
| 3.6 | Zurück-Geste | Fokus kehrt auf die Kachel in der Galerie zurück, nicht an den Anfang der Liste |

## 4. Set hinzufügen

| Schritt | Aktion | Erwartete Ansage / Verhalten |
| --- | --- | --- |
| 4.1 | In der Galerie «Set hinzufügen» | Schaltfläche ist beschriftet; Fokus im Dialog auf dem Titel «Set hinzufügen» |
| 4.2 | Setnummer eingeben | Feld mit Beschriftung; ungültige Nummer: Fehlermeldung wird angesagt |
| 4.3 | «Barcode scannen» | Beim ersten Mal der Zweck der Kamera, dann «Erlauben»; im Scanner «Licht ein», «Nummer eintippen», «Schliessen» erreichbar |
| 4.4 | Barcode erkannt | «Erkannt: <Nummer>» wird ohne Fokuswechsel angesagt |
| 4.5 | Set anlegen | Fortschritt und Ergebnis («… hinzugefügt» bzw. Fehler) werden angesagt; Fokus geht nicht verloren |

## 5. Teile

| Schritt | Aktion | Erwartete Ansage / Verhalten |
| --- | --- | --- |
| 5.1 | «Sammlung», dann «Teile» im Umschalter oben | Kennzahlen oben werden als Gruppe mit Wert und Bezeichnung gelesen |
| 5.2 | Filter öffnen | Filterblatt: Farbe, Kategorie, Ersatzteile je mit Beschriftung und aktuellem Wert; Schliessen erreichbar |
| 5.3 | Liste abwischen | Farbüberschriften werden als Überschrift angesagt (mit Überschriften-Navigation von Farbe zu Farbe springen) |
| 5.4 | Eine Teilezeile | **Ein** Fokus mit Name, «Teil 3001», Farbe und Anzahl |
| 5.5 | Zeile doppelt tippen | Detaildialog: «Details öffnen», danach die Sets, in denen das Teil steckt |
| 5.6 | Eigenes Teil löschen | Snackbar mit «Rückgängig» wird vorgelesen |
| 5.7 | «Sammlung», dann «Minifiguren» im Umschalter | Kachel mit Name, «Figur sw0001» und Anzahl in einem Fokus |

## 6. Finanzen und Gutscheine

| Schritt | Aktion | Erwartete Ansage / Verhalten |
| --- | --- | --- |
| 6.1 | Reiter «Finanzen» | Wertkacheln mit Betrag und Bezeichnung in einem Fokus; Beträge mit Währung |
| 6.2 | Preisdiagramm | Hat eine Beschreibung (Zeitraum, Wertentwicklung), wird nicht als leeres Bild übersprungen |
| 6.3 | «Mehr» → «Gutscheine» | Fokus auf «Gutscheine» (Überschrift); «Gutschein hinzufügen» erreichbar |
| 6.4 | Gutschein-Karte | Von der Nummer werden nur die letzten Ziffern gelesen, die PIN gar nicht; «PIN anzeigen, Schaltfläche» |
| 6.5 | «PIN anzeigen» | Erst die Gerätesperre (Fingerabdruck/PIN), danach wird die PIN gelesen |
| 6.6 | «PIN von Gutschein <Nummer> kopieren» | Bestätigung als Snackbar; die PIN selbst wird **nicht** vorgelesen (Android 13+: Zwischenablage als vertraulich markiert) |
| 6.7 | Menü einer Karte | «Aktionen für Gutschein <Nummer>»; Guthaben, PDF, Bearbeiten, Löschen einzeln erreichbar |
| 6.8 | App in den Hintergrund und zurück | Klartext-PIN ist wieder verborgen |

## 7. Freigabe

| Schritt | Aktion | Erwartete Ansage / Verhalten |
| --- | --- | --- |
| 7.1 | «Mehr» → «Konto & Einstellungen» → «Freigaben» | Fokus auf «Freigaben»; Untertitel wird gelesen |
| 7.2 | «Person einladen» | Felder «E-Mail-Adresse», «Name der Person», «Dein Name in der Einladung» beschriftet |
| 7.3 | «Was sie sehen darf» | Jeder Bereich als Schalter/Kontrollkästchen mit Zustand («ein»/«aus») |
| 7.4 | «Einladen» | «Einladung an <Adresse> verschickt.» wird angesagt |
| 7.5 | Liste «Deine Freigaben» | Pro Freigabe ein Fokus mit Name, Status («aktiv»), «gültig bis …», «zuletzt geöffnet …» |
| 7.6 | Gastansicht (Einladungslink auf einem zweiten Gerät öffnen) | Code-Eingabe beschriftet; danach dieselben Ansagen wie in Galerie und Teilen, ohne Bearbeiten-Schaltflächen |

## 8. Quer durch die App

| Schritt | Aktion | Erwartete Ansage / Verhalten |
| --- | --- | --- |
| 8.1 | App-Sperre auslösen (Sperrzeit abwarten) | «BrickInventory ist gesperrt»; «Entsperren» erreichbar; nichts aus der App dahinter ist fokussierbar |
| 8.2 | App-Übersicht (Recents) | Vorschau ist verdeckt; TalkBack liest keinen Inhalt aus der Vorschau |
| 8.3 | Dialoge allgemein | Fokus springt in den Dialog und nach dem Schliessen zurück auf das auslösende Element |
| 8.4 | Ladeanzeigen | Ein laufender Abruf wird angesagt («wird geladen …»), nicht stumm |

## Ergebnisse

Pro Schritt: **OK**, **Mangel** (Kurzbeschreibung, was TalkBack tatsächlich sagt) oder **n. g.** (nicht geprüft,
mit Grund). Ein Mangel wird als Issue mit Schrittnummer erfasst.

| Datum | Gerät / Android | TalkBack-Fassung | App-Fassung | Prüfer/in |
| --- | --- | --- | --- | --- |
| | | | | |

| Schritt | Ergebnis | Grosse Schrift | Tatsächliche Ansage / Bemerkung | Issue |
| --- | --- | --- | --- | --- |
| 1.1 – 1.9 Anmeldung | | | | |
| 2.1 – 2.6 Galerie | | | | |
| 3.1 – 3.6 Set-Detail | | | | |
| 4.1 – 4.5 Set hinzufügen | | | | |
| 5.1 – 5.7 Teile und Minifiguren | | | | |
| 6.1 – 6.8 Finanzen und Gutscheine | | | | |
| 7.1 – 7.6 Freigabe | | | | |
| 8.1 – 8.4 Quer durch die App | | | | |

Abweichungen einzelner Schritte unter der Tabelle mit Schrittnummer festhalten (z. B. «3.5: Snackbar verschwindet,
bevor TalkBack sie erreicht»).
