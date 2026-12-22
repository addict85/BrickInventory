# SSE endpoint for the CSV import progress

*[Deutsch](sse-endpoint.de.md) · English*

**Status: implemented on the server.** The endpoint exists in the
backend (`routes/api/setsImport.ts`, subscription in `src/sets/csvImport/csvImport.ts`) and is used by the Android app and the web app.
This file documents how they work together.

## Endpoint

```
GET /api/v2/sets/import/csv/stream
Authorization: Bearer <token>      # Android (OkHttp)
# OR  session cookie               # web app (EventSource with withCredentials; no ?token=)
Accept: text/event-stream
# optional ?language=de|en|fr|it   (EventSource sets no Accept-Language)
```

Every event is a `data:` line with the same JSON schema as the
existing `/status` endpoint:

```json
{ "success": true, "status": "running", "total": 1200, "done": 640,
  "current": "10256 Taj Mahal", "ok": 630, "warn": 8, "err": 2, "results": [...] }
```

As soon as `status` is no longer `running`/`pending` (`done`/`cancelled`/`error`),
the server sends a last event and closes the stream.

## How it works on the server (routes/api/setsImport.ts)

- The import job reports every new state via PostgreSQL `LISTEN/NOTIFY`
  (`emitJobStatus` in `src/jobQueue/tracking/importJob.ts`), so that a stream in
  a web process other than the job process learns of it too.
- The stream handler subscribes to the signal of its account
  (`subscribeCsvImportStatus`), then reads the state from the database and
  sends it only if it has changed. A catch-up tick every 120 s catches
  a lost signal.
- Heartbeat comment lines (`: keep-alive`) every 20 s keep the connection
  open through proxies (`src/account/http/stream.ts`); `req.on('close')` cleans up
  subscription and timer. Open streams per account are limited by `accountGate('stream')`.
- The `/status` endpoint stays unchanged as a fallback.

## Client behaviour

| Situation                                   | Behaviour                                       |
|--------------------------------------------|-------------------------------------------------|
| Android, app open, import running          | Live updates via SSE (OkHttp `okhttp-sse`)      |
| Android, SSE error                         | Automatic fallback to `/status` polling         |
| Android, app in the background             | `CsvImportWorker` (WorkManager, no foreground service) follows the stream, otherwise `/status` |
| Web app, modern browser                    | Live updates via `EventSource`                  |
| Web app, SSE error / no EventSource        | Automatic fallback to `/status` polling         |

## nginx / reverse proxy

For the stream route **no response buffering** may be active, otherwise
the events arrive bundled only at the end. The handler already sets
`X-Accel-Buffering: no` for this. If needed, additionally in the nginx location:

```
proxy_buffering off;
proxy_cache off;
proxy_read_timeout 3600s;
```
