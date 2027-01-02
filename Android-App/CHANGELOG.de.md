# Änderungen der Android-App

*Deutsch · [English](CHANGELOG.md)*

Was man in jeder Fassung der App bemerkt, die neuste zuerst; Fassungen bis 2026.12.27.1 haben keinen Abschnitt. Die
Fassung ist das Datum ihres Tags `android-v…` ([`docs/ANDROID-RELEASE.de.md`](../docs/ANDROID-RELEASE.de.md)). Die Web-App
hat ihre eigene Liste: [`Web-App/CHANGELOG.de.md`](../Web-App/CHANGELOG.de.md).

## [Unreleased]

## [2027.1.2.1] - 2027-01-02

Aktualisiere zuerst den Server: Einige Punkte unten brauchen Version 2.8.0.

### Neu

- Während ein Set angelegt wird, kannst du im Hintergrund weitermachen; das frühere *Abbrechen* brach dort nichts ab.
- Solange die Adresse des Servers geprüft wird, ist das Feld gesperrt, und die Prüfung lässt sich abbrechen.
- Mit einem Server ab Version 2.8.0 musst du ein erneuertes Zertifikat nicht mehr auf jedem Gerät bestätigen, sofern
  der Server es nachweisen kann.

### Geändert

- Galerie und Minifiguren fragen den Server bei jedem Öffnen. Was im Web oder auf einem anderen Gerät dazukam, erscheint
  sofort.
- Die Finanzlisten laden seitenweise und bleiben so auch bei grossen Sammlungen vollständig.
- Das Abmelden und das Entfernen einer erhaltenen Freigabe warten nicht mehr auf den fremden Server.
- Antwortet ein Server nicht, wartet die App nicht mehr endlos.
- Lange Wörter werden bei grosser Schrift getrennt, und die Knöpfe der Merkliste rücken unter die Suche.
- Französisch und Italienisch duzen dich überall und nennen das Menü der Web-App so, wie es dort heisst.

### Behoben

- Ein Stück weniger oder mehr ändert nur noch die Menge. Bisher konnten der angezeigte Preis und Zustand jene eines
  anderen Kaufs ersetzen.
- Offline gemachte Änderungen gehen nicht mehr verloren, wenn ein Proxy anstelle des Servers antwortet.
- Ein abgelehnter Eintrag oder ein misslungener Scan kommt in sein Formular zurück, mit deinen Eingaben und dem Grund.
- Eine widerrufene Freigabe verschwindet aus der Liste deiner Freigaben.
- Das Feld eines Preisalarms ist nach einem Wechsel der Kontowährung leer; bisher konnte der alte Betrag in der neuen
  Währung gespeichert werden.
- Der gewählte Besitzer bleibt beim Drehen des Geräts erhalten.

### Sicherheit

- Das Widget verbirgt seine Beträge, sobald die PIN der App fällig ist, auch auf einem Gerät ohne Bildschirmsperre.
- Die Einstellungen der App gehen nicht mehr in eine Sicherung des Geräts oder auf ein neues Gerät mit.
- Eine vom System unterbrochene Abmeldung wird beim nächsten Start beendet; es bleiben keine Daten des Kontos zurück.

## [2027.1.1.1] - 2027-01-01

### Behoben

- PDF, Nummer und PIN eines Gutscheins, die Verwaltung und die Einstellungen zum zweiten Faktor öffnen sich nach der
  Bestätigung mit Fingerabdruck oder Bildschirmsperre wieder. Die veröffentlichte App konnte die Bestätigung gar nicht
  senden und meldete, der Server sei nicht erreicht worden.
- Das Abmelden von einer fremden Freigabe sowie «Wiederholen» und «Abbrechen» auf der Seite *Jobs* erreichen den Server
  wieder. Sie hatten denselben Fehler.

## [2026.12.31.1] - 2026-12-31

### Geändert

- Nach einem Wechsel zwischen BrickLink und Brick Owl nennen Finanzen und Detailseiten auch den Dienst, von dem die
  älteren Preise im Verlauf kommen, mit Link. Dafür braucht es einen Server ab Version 2.5.2.

### Behoben

- Nach der Bestätigung mit Fingerabdruck oder Bildschirmsperre (etwa für das PDF eines Gutscheins) wiederholt die App
  eine unterwegs verlorene Anfrage, statt aufzugeben. Sie behauptet auch nicht mehr, der Server habe abgelehnt, wenn er
  gar nicht erreicht wurde.

## [2026.12.30.1] - 2026-12-30

### Neu

- Die Seite *Jobs* zeigt auch die heutigen Aufrufe bei Brick Owl und den Job, der die Brick-Owl-IDs nachlädt.
  Administratoren können die Tagesgrenze ändern, sofern der Server die Aufrufe zählt.

### Geändert

- Die Seite *Hintergrundarbeiten* heisst jetzt *Jobs*.

## [2026.12.29.2] - 2026-12-29

### Neu

- Mit einem Server ab Fassung 2.4.0 können die Marktpreise auch von Brick Owl kommen; den Dienst wählt der Administrator
  des Servers in der Web-App. Finanzen und Detailseiten nennen den Dienst, von dem die Preise kommen, mit Link.

### Geändert

- Einstellungen → Datenschutz zeigt den Hinweis, den BrickLink für die Nutzung seiner Schnittstelle vorschreibt, und
  eine Adresse für Fragen.
- Das Startprofil, das die ersten Starts nach einem Update beschleunigt, ist erneuert.

## [2026.12.29.1] - 2026-12-29

Ein Server ab Version 2.3.0 verlangt, dass jede App ihre Anfragen signiert. Will die App nach dem Update des Servers eine
neue Anmeldung, melde dich einmal neu an; noch nicht gesendete Änderungen bleiben auf dem Gerät.

### Neu

- Die App unterscheidet, warum ein Server ein Gerät nicht bindet: Lässt es sich gar nicht binden, sagt sie das bei der
  Anmeldung und auf der Geräteseite und nennt, was der Betreiber des Servers tun kann, statt dich immer wieder zur neuen
  Anmeldung aufzufordern.
- Ein Server kann auch Geräte ohne Gerätenachweis binden, etwa mit einem eigenen Android, wenn sein Betreiber das
  zulässt; die Geräteliste kennzeichnet sie.

### Geändert

- Vorschaubilder, die schon auf dem Telefon liegen, erscheinen sofort, auch wenn dein Server langsam oder nicht
  erreichbar ist; neuere Bilder werden im Hintergrund geholt.
- Das Set-Detail führt gleich oben zu den Teilen und Minifiguren.
- Ein Tippen auf das Widget öffnet die Finanzen.
- Die Einrichtung hebt immer nur einen Knopf hervor, und der andere ist gut zu sehen. Das Feld für den Einmalcode heisst
  kürzer, und die Katalogsuche hat bei grosser Schrift Platz.
- Die Datenschutzerklärung sagt genau, was nach dem Abmelden auf dem Gerät bleibt, was von einem Gutschein aufbewahrt
  wird und dass das Öffnen einer Freigabe den Server in ihrem Link kontaktiert. In der Fassung ohne Google-Dienste nennt
  sie nur, was diese Fassung enthält.
- Die Fassung ohne Google-Dienste sagt in den Einstellungen, dass sie keine Aktualisierungen meldet.

### Behoben

- Ein Filter auf ein Konto oder einen Lagerort ohne Sets hinterlässt keine leere Galerie ohne Ausweg mehr: Der Filter
  bleibt sichtbar und lässt sich entfernen.
- Beim schnellen Tippen in ein Suchfeld gehen keine Buchstaben mehr verloren.
- Das Scannen eines Strichcodes endet nicht mehr ohne Ergebnis, wenn die Prüfung deiner Sammlung fehlschlägt.
- Der Scanner liest hinter dem Dialog eines Treffers keine Kamerabilder mehr, das spart Akku.
- Ein Preisalarm zeigt die Währung, in der er gespeichert wurde, auch wenn du deine Währung wechselst.
- Ohne BrickLink-Zugang sagt die Seite der Preisalarme, dass kein Alarm auslösen kann, und bietet keinen neuen an.
- Auf einem Server, der bei LEGO keine Guthaben abfragt, bietet die Gutscheinseite keine Abfrage mehr an.
- Die Suche in einer geteilten Sammlung stellt weniger Anfragen, und ein Server mit falschen Gesamtzahlen lässt die App
  nicht mehr endlos laden.

### Sicherheit

- Eine Änderung, die gerade gesendet wird, während du das Konto wechselst, geht nicht mehr unter dem anderen Konto hinaus.
- Eine Abmeldung im ungünstigen Moment beendet nicht mehr gleich die nächste Anmeldung; die Zahl falscher
  App-PIN-Eingaben übersteht das Beenden der App.

[Unreleased]: https://github.com/addict85/BrickInventory/compare/android-v2027.1.1.1...HEAD
[2027.1.2.1]: https://github.com/addict85/BrickInventory/compare/android-v2027.1.1.1...android-v2027.1.2.1
[2027.1.1.1]: https://github.com/addict85/BrickInventory/compare/android-v2026.12.31.1...android-v2027.1.1.1
[2026.12.31.1]: https://github.com/addict85/BrickInventory/compare/android-v2026.12.30.1...android-v2026.12.31.1
[2026.12.30.1]: https://github.com/addict85/BrickInventory/compare/android-v2026.12.29.2...android-v2026.12.30.1
[2026.12.29.2]: https://github.com/addict85/BrickInventory/compare/android-v2026.12.29.1...android-v2026.12.29.2
[2026.12.29.1]: https://github.com/addict85/BrickInventory/compare/android-v2026.12.27.1...android-v2026.12.29.1
