# ADR 0008: Eigene Auftragswarteschlange in PostgreSQL

*Deutsch · [English](0008-own-job-queue.md)*

**Stand:** angenommen. **Bereich:** `src/jobQueue`, `jobs/`, Tabelle `jobs`.

## Entscheid

Hintergrundarbeit (Preise, Katalog, Bilder, Anleitungen, Importe) steht als Zeile in der Tabelle
`jobs`. Der Prozess mit `ROLE=jobs` holt Zeilen mit `FOR UPDATE SKIP LOCKED`, führt sie unter dem
Konto des Auftrags aus (`runAsJobAccount`) und meldet Fortschritt über `LISTEN/NOTIFY`. Es gibt keinen
Broker (Redis, RabbitMQ) und keine fremde Warteschlangenbibliothek.

## Gründe

- Ein Auftrag entsteht in derselben Transaktion wie die Daten, die ihn auslösen: kein verlorener oder
  doppelter Auftrag zwischen Datenbank und Broker.
- Der Zeilenschutz gilt auch für Aufträge (`assert_account`); ein Broker sähe ihn nicht.
- Eine Selbsthosting-Installation hat einen Dienst weniger zu betreiben und zu sichern.
- Die Last (einige tausend Aufträge am Tag) liegt weit unter dem, was `SKIP LOCKED` trägt.

## Folgen

Zeitpläne, Pausen, Wiederholungen und exklusive Sperren sind eigener Code (`jobQueue/state`,
`jobQueue/tracking`, `jobQueue/admin`). Wächst die Last um Grössenordnungen, ist ein Broker neu zu
bewerten.

Die Reihenfolge entscheidet sich beim Belegen, sie wird nicht gespeichert: zuerst Arten, auf die jemand wartet
(`interactive`), dann das Konto mit den wenigsten laufenden Aufträgen, dann die Fälligkeit; den letzten freien
Platz eines Arbeiters bekommen nur interaktive Arten. Eine feste Grenze je Konto gibt es bewusst nicht, sie
würde nur eine Installation mit einem Konto bremsen. Alle fünf Minuten trägt der Jobs-Prozess fehlende geplante
Läufe nach.
