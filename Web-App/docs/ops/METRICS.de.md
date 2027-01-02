# Metriken und Beobachtbarkeit

*Deutsch · [English](METRICS.md)*

`app` liefert unter `/metrics` das Textformat von Prometheus (`src/infra/metrics.ts`,
ohne Fremdbibliothek); `jobs` öffnet mit `METRICS_PORT` nur diesen Pfad. Zugriff:
ohne `METRICS_TOKEN` nur vom selben Rechner ohne Proxy, mit Token (mindestens
24 Zeichen, sonst verweigert der Start) nur mit `Authorization: Bearer <Token>` (README.md, „Betrieb“).

| Name | Art | Labels | Bedeutung |
|---|---|---|---|
| `http_requests_total` | counter | `method`, `route`, `status` | HTTP-Antworten je Routenmuster (nie der rohe Pfad) |
| `http_request_duration_seconds` | histogram | `method`, `route` | Zeit bis zum letzten Byte |
| `external_requests_total` | counter | `host`, `outcome` | Abrufe bei Rebrickable, BrickLink, Brick Owl, Brickset, EZB …; ein fremder Host heisst `other` |
| `external_request_duration_seconds` | histogram | `host` | Zeit bis zum Antwortkopf |
| `jobs_runs_total` | counter | `type`, `result` | beendete Auftragsläufe |
| `job_duration_seconds` | histogram | `type`, `result` | Dauer eines Auftragslaufs |
| `jobs_queue` | gauge | `type`, `status` | Aufträge in der Tabelle, beim Abruf gelesen |
| `jobs_heartbeat_age_seconds` | gauge | — | Alter des Lebenszeichens des Auftragsprozesses; fehlt ohne eines |
| `db_pool_connections` | gauge | `pool`, `state` | Verbindungen je Pool (`total`, `idle`, `waiting`) |
| `contract_responses_sampled_total` | counter | — | Antworten, die im Betrieb stichprobenweise gegen den API-Vertrag geprüft wurden (`CONTRACT_SAMPLE_PERCENT`, Vorgabe 1 %) |
| `contract_response_mismatch_total` | counter | `route` | geprüfte Antworten, die vom Vertrag abweichen; die Antwort ging unverändert hinaus, das Log nennt die Abweichung höchstens alle 10 Minuten je Route |
| `app_logs_dropped_total` | counter | `reason` | Logzeilen, die nicht in `app_logs` kamen: `buffer_full` (Datenbank zu langsam, mehr als 2000 warten), `write_failed` (INSERT gescheitert); auf stdout stehen sie trotzdem |

`test/ops/metrics-db.test.js` hält die Tabelle mit dem Code zusammen: Jede Familie, die
ein Lauf erzeugt, muss hier stehen.

## Protokoll und Anfragekennung

Eine JSON-Zeile je Meldung (`time`, `level`, `message`, `pid`, `rid`, `context`) auf
stdout/stderr, daneben in `app_logs`. `rid` ist die Kennung der Anfrage (`X-Request-Id`
vom Reverse-Proxy oder eine eigene), auch in jeder Fehlerantwort als `request_id`. Damit lassen
sich Protokollzeile, Antwort und Metrik einer Anfrage zusammenführen.

## Kein OpenTelemetry

Bewusst ohne OpenTelemetry-SDK: Es brächte ein Dutzend Pakete für Spuren über einen
einzigen Dienst und eine Datenbank. Prometheus liest `/metrics` direkt; wer OTLP braucht,
lässt den OpenTelemetry Collector mit dem Prometheus-Empfänger `/metrics` abfragen —
ohne Änderung an der App.
