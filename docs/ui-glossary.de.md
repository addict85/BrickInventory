# Glossar der Oberfläche

*Deutsch · [English](ui-glossary.md)*

Welches Wort beide Apps für welchen Begriff zeigen. Wer einen Oberflächentext schreibt
(`Web-App/public/locales/*.js`, `Android-App/core-resources/src/main/res/values*/strings.xml`),
nimmt das Wort aus dieser Tabelle; das Glossar des Codes (englische Bezeichner) steht in
`Web-App/docs/glossary.md`.

| Begriff | Deutsch | English | Français | Italiano | Bedeutung |
|---|---|---|---|---|---|
| Marktpreis | Marktpreis | market price | prix du marché | prezzo di mercato | Preis **eines Stücks** beim gewählten Preisdienst, BrickLink oder Brick Owl (Neu oder Gebraucht). Steht bei mehr als einem Exemplar mit „je Stück“. |
| Marktwert | Marktwert | market value | valeur marchande | valore di mercato | **Summe** der Marktpreise über alle Exemplare (Finanzen, Sammlung, Widget). Nie „Wert“ allein. |
| Kaufpreis | Kaufpreis | purchase price | prix d’achat | prezzo d’acquisto | Was ein Exemplar gekostet hat; je Kauf eine Zeile. |
| Gewinn / Verlust (G/V) | Gewinn / Verlust, kurz G/V | profit / loss, P/L | gain / perte, G/P | guadagno / perdita, G/P | Marktpreis minus Kaufpreis; die Kurzform nur in engen Spalten, mit Tooltip und Legende. |
| Set | Set | set | set | set | Eine Setnummer in der Sammlung, gleich wie viele Schachteln. |
| Exemplar | Exemplar | copy | exemplaire | esemplare | Eine Schachtel eines Sets. „3 Sets · 5 Exemplare“: drei Nummern, fünf Schachteln. |
| Teil | Teil | part | pièce | pezzo | Ein Element aus Rebrickable; Name auf Deutsch Wort für Wort (`shared/part-words.json`). |
| Minifigur | Minifigur | minifigure | minifigurine | minifigura | Die Kachel „Minifiguren“ der Sammlung erscheint erst ab einer. |
| Anleitung | Anleitung | instructions | notice | istruzioni | Bauanleitung als PDF. Die Kachel „Anleitungen“ erscheint erst ab einer. |
| Lagerort | Lagerort | storage location | emplacement | ubicazione | |
| Merkliste | Merkliste | wishlist | liste de souhaits | lista dei desideri | „Wanted list“ nur für BrickLinks eigene Datei (XML). |
| Administrator | Administrator | administrator | administrateur | amministratore | Wer den Server betreibt; Meldungen an Nutzer sagen „Bitte den Administrator …“, Betreiber-Details stehen eingeklappt. |
| Koppeln | Koppeln | pair | appairer | abbinare | Die App per QR-Code mit dem Konto verbinden; der Kurzvergleich heisst „Vergleichscode“. |

Regeln

- Marktpreis ist immer ein Stückpreis, Marktwert immer eine Summe.
- „Sets“ zählt Nummern, „Exemplare“ zählt Schachteln; beide Apps zeigen beide Zahlen nebeneinander.
- Eine Kennzahl ohne Inhalt (0 Anleitungen, 0 Minifiguren) wird nicht gezeigt, wenn sie keine Handlung auslöst.
- Löschen: Was sich zurückholen lässt (Papierkorb oder „Rückgängig“, etwa Set, Teil, Minifigur,
  Lagerort), löschen beide Apps ohne Rückfrage; danach steht eine Meldung mit „Rückgängig“. Die Android-App
  löscht so auch Preisalarm, eigene Anleitung, Gutschein, Kauf, empfangene Freigabe, Absturzbericht und
  Eintrag der Brickset-Warteschlange: Der Server erfährt es erst, wenn die Meldung ohne „Rückgängig“ endet. Eine Rückfrage gibt
  es nur für Löschungen ohne Weg zurück (Konto, Geräte, Passkeys, Sammlung leeren, endgültig aus dem
  Papierkorb).
- Offline: Die Web-App sperrt Änderungen, solange der Server nicht erreichbar ist; die Android-App
  merkt sie vor und sendet sie nach. Der Hinweis „Wieso?“ der Web-App sagt das.
- Gedankenstrich im Text der Web-App ist „ — “; „–“ steht nur in Bereichen ohne Leerzeichen (3–32, A–Z). Vor „…“ steht kein
  Leerzeichen.
- Fehlermeldungen beginnen nicht mit „Fehler:“; Farbe und Symbol sagen schon, dass es einer ist.
