# ADR 0010: Ein Image, getrennte Rollen, mehrere Web-Prozesse möglich

*Deutsch · [English](0010-web-processes.md)*

**Stand:** angenommen. **Bereich:** `server.ts`, `src/infra/processWide.ts`, `db/pgNotify.ts`.

## Entscheid

Ein Image läuft als `ROLE=web` (HTTP) oder `ROLE=jobs` (Aufträge); `both` nur in der Entwicklung.
Der Web-Prozess hält keinen Zustand, den ein zweiter Web-Prozess kennen müsste: Sitzungen, Drosseln,
Idempotenz und Bewertungen liegen in PostgreSQL, Benachrichtigungen gehen über `LISTEN/NOTIFY`.
Die Standardinstallation startet einen Web-Prozess; mehrere hinter einem Reverse-Proxy sind vorgesehen.

## Gründe

- Eine kleine Installation braucht einen Prozess; eine grössere skaliert ohne Codeänderung.
- Prozessweiter Zustand ist die häufigste Ursache für Fehler, die erst mit zwei Instanzen auftreten;
  er ist deshalb verboten (`biome/server-bans.grit`) oder nennt seinen Grund in `REASONS`
  (`src/infra/processWide.ts`, etwa Zwischenspeicher, die nur Arbeit sparen).
- Aufträge brauchen andere Rechte als Anfragen (`assert_account`, Systemrolle); getrennte Rollen
  halten die Rechte des Web-Prozesses klein.

## Folgen

Ein neuer Zwischenspeicher im Prozess muss ohne Abgleich richtig bleiben oder über die Datenbank
laufen. Starke ETags (`listTag`) sind über Instanzen gleich, weil sie nur vom Inhalt abhängen.
