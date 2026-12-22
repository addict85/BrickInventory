# SSE-Endpoint für den CSV-Import-Fortschritt

*Deutsch · [English](sse-endpoint.md)*

**Status: serverseitig implementiert.** Der Endpoint existiert jetzt im
Backend (`routes/api/setsImport.ts`, Abo in `src/sets/csvImport/csvImport.ts`) und wird von der Android-App sowie der Webapp
genutzt. Diese Datei dokumentiert das Zusammenspiel.

## Endpoint

```
GET /api/v2/sets/import/csv/stream
Authorization: Bearer <token>      # Android (OkHttp)
# ODER  Sitzungs-Cookie            # Webapp (EventSource mit withCredentials; kein ?token=)
Accept: text/event-stream
# optional ?language=de|en|fr|it   (EventSource setzt kein Accept-Language)
```

Jedes Event ist eine `data:`-Zeile mit demselben JSON-Schema wie der
bestehende `/status`-Endpoint:

```json
{ "success": true, "status": "running", "total": 1200, "done": 640,
  "current": "10256 Taj Mahal", "ok": 630, "warn": 8, "err": 2, "results": [...] }
```

Sobald `status` nicht mehr `running`/`pending` ist (`done`/`cancelled`/`error`),
sendet der Server ein letztes Event und schliesst den Stream.

## Serverseitige Funktionsweise (routes/api/setsImport.ts)

- Der Import-Job meldet jeden neuen Stand über PostgreSQL `LISTEN/NOTIFY`
  (`emitJobStatus` in `src/jobQueue/tracking/importJob.ts`), damit auch ein Stream in
  einem anderen Webprozess als dem Job-Prozess davon erfährt.
- Der Stream-Handler abonniert das Signal seines Kontos
  (`subscribeCsvImportStatus`), liest dann den Stand aus der Datenbank und
  schickt ihn nur, wenn er sich geändert hat. Ein Nachholtakt alle 120 s fängt
  ein verlorenes Signal auf.
- Heartbeat-Kommentarzeilen (`: keep-alive`) alle 20 s halten die Verbindung
  durch Proxies offen (`src/account/http/stream.ts`); `req.on('close')` räumt
  Abo und Timer auf. Offene Streams je Konto begrenzt `accountGate('stream')`.
- Der `/status`-Endpoint bleibt unverändert als Fallback erhalten.

## Client-Verhalten

| Situation                                   | Verhalten                                       |
|--------------------------------------------|-------------------------------------------------|
| Android, App offen, Import läuft           | Live-Updates über SSE (OkHttp `okhttp-sse`)     |
| Android, SSE-Fehler                        | Automatischer Fallback auf `/status`-Polling    |
| Android, App im Hintergrund                | `CsvImportWorker` (WorkManager, kein Vordergrunddienst) folgt dem Stream, sonst `/status` |
| Webapp, moderner Browser                   | Live-Updates über `EventSource`                 |
| Webapp, SSE-Fehler / kein EventSource      | Automatischer Fallback auf `/status`-Polling    |

## nginx / Reverse-Proxy

Für die Stream-Route darf **kein Response-Buffering** aktiv sein, sonst
kommen die Events gebündelt erst am Ende an. Der Handler setzt dafür bereits
`X-Accel-Buffering: no`. Falls nötig zusätzlich in der nginx-Location:

```
proxy_buffering off;
proxy_cache off;
proxy_read_timeout 3600s;
```
