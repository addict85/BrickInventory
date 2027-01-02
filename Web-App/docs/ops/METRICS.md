# Metrics and observability

*[Deutsch](METRICS.de.md) · English*

`app` serves the Prometheus text format under `/metrics` (`src/infra/metrics.ts`,
without a third-party library); with `METRICS_PORT`, `jobs` opens only this path. Access:
without `METRICS_TOKEN` only from the same machine without a proxy, with a token (at least
24 characters, otherwise the start refuses) only with `Authorization: Bearer <token>` (README.md, “Metrics and log”).

| Name | Type | Labels | Meaning |
|---|---|---|---|
| `http_requests_total` | counter | `method`, `route`, `status` | HTTP responses per route pattern (never the raw path) |
| `http_request_duration_seconds` | histogram | `method`, `route` | time to the last byte |
| `external_requests_total` | counter | `host`, `outcome` | requests to Rebrickable, BrickLink, Brick Owl, Brickset, ECB …; a foreign host is called `other` |
| `external_request_duration_seconds` | histogram | `host` | time to the response header |
| `jobs_runs_total` | counter | `type`, `result` | finished job runs |
| `job_duration_seconds` | histogram | `type`, `result` | duration of a job run |
| `jobs_queue` | gauge | `type`, `status` | jobs in the table, read at the scrape |
| `jobs_heartbeat_age_seconds` | gauge | — | age of the job process's sign of life; missing without one |
| `db_pool_connections` | gauge | `pool`, `state` | connections per pool (`total`, `idle`, `waiting`) |
| `contract_responses_sampled_total` | counter | — | responses checked by sampling against the API contract in production (`CONTRACT_SAMPLE_PERCENT`, default 1 %) |
| `contract_response_mismatch_total` | counter | `route` | checked responses that deviate from the contract; the response went out unchanged, the log names the deviation at most every 10 minutes per route |
| `app_logs_dropped_total` | counter | `reason` | log lines that did not get into `app_logs`: `buffer_full` (database too slow, more than 2000 waiting), `write_failed` (INSERT failed); they are on stdout nevertheless |

`test/ops/metrics-db.test.js` keeps the table together with the code: every family that
a run produces must be listed here.

## Log and request identifier

One JSON line per message (`time`, `level`, `message`, `pid`, `rid`, `context`) on
stdout/stderr, in addition in `app_logs`. `rid` is the identifier of the request (`X-Request-Id`
from the reverse proxy or an own one), also in every error response as `request_id`. This lets you
join the log line, response and metric of a request.

## No OpenTelemetry

Deliberately without the OpenTelemetry SDK: it would bring a dozen packages for traces across a
single service and a database. Prometheus reads `/metrics` directly; whoever needs OTLP
lets the OpenTelemetry Collector with the Prometheus receiver scrape `/metrics` —
without a change to the app.
