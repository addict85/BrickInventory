# ADR 0007: Zeilenschutz mit Kontonachweis, eine Verbindung je Anfrage

*Deutsch · [English](0007-row-security-with-account-proof.md)*

**Stand:** angenommen. **Bereich:** `db/transaction.ts`, `src/infra/accountContext.ts`, `src/infra/area.ts`,
`postgres/app-role.sh`.

## Entscheid

Jede Tabelle mit Kontodaten hat Row-Level-Security (`FORCE`). Wer fragt, weist das Konto je
Transaktion in der Datenbank nach: eine Anfrage mit dem Klartext ihrer Sitzung oder ihres Tokens
(`prove_account`), ein Auftrag mit `assert_account`, das nur die Jobs-Rolle darf. Arbeit über alle
Konten läuft in einem benannten Systemrahmen, jeder auf einer Liste mit Grund
(`scripts/checks/system-frames.json`).

Die Lesezugriffe einer Anfrage laufen zusammen in einer Transaktion auf einer Verbindung
(`readTogether`). Ein `Promise.all` darin (etwa `setList` in `src/sets/repository/sets.ts`) ist nicht
parallel: `pg` stellt die Abfragen einer Verbindung hintereinander an. Das bleibt so.

## Gründe

- Ein vergessener `WHERE user_id = …` gibt keine fremden Zeilen heraus; eingeschleustes SQL kann das
  Konto nicht wählen, weil der Nachweis ein Geheimnis braucht, das nur die Anfrage hat.
- Mehrere Verbindungen je Anfrage hiessen je Verbindung ein Nachweis und eine Prüfung vor COMMIT,
  mehr Plätze im Pool unter Last und Lesestände aus verschiedenen Zeitpunkten. Die schweren Lesewege
  (Setliste, Bewertung) sind durch gespeicherte Stände (`set_valuation`, `parts_summary`) schnell
  genug; ein messbarer Gewinn durch Parallelität stand dem nicht gegenüber.

## Folgen

Ein Dienst, der über alle Konten arbeitet, betritt `asSystem(…)` mit Grund; `check-system-frames.js`
hält die Liste. Wer einen Leseweg parallelisieren will, braucht eigene Transaktionen mit eigenem
Nachweis und nimmt verschiedene Lesestände in Kauf.
