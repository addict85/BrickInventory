# ADR 0008: Own job queue in PostgreSQL

*[Deutsch](0008-own-job-queue.de.md) · English*

**Status:** accepted. **Scope:** `src/jobQueue`, `jobs/`, table `jobs`.

## Decision

Background work (prices, catalogue, images, instructions, imports) is stored as a row in the table
`jobs`. The process with `ROLE=jobs` fetches rows with `FOR UPDATE SKIP LOCKED`, runs them under the
account of the job (`runAsJobAccount`) and reports progress via `LISTEN/NOTIFY`. There is no
broker (Redis, RabbitMQ) and no third-party queue library.

## Reasons

- A job is created in the same transaction as the data that triggers it: no lost or
  duplicate job between database and broker.
- Row security also applies to jobs (`assert_account`); a broker would not see it.
- A self-hosted installation has one service less to run and back up.
- The load (a few thousand jobs per day) is far below what `SKIP LOCKED` can carry.

## Consequences

Schedules, pauses, retries and exclusive locks are own code (`jobQueue/state`,
`jobQueue/tracking`, `jobQueue/admin`). If the load grows by orders of magnitude, a broker has to be
re-evaluated.

The order is decided at the claim, not stored: kinds someone waits for (`interactive`) first, then the account
with the fewest running jobs, then the due time; the last free place of a worker takes only interactive kinds.
There is deliberately no fixed limit per account, it would only slow down an installation with one account.
Every five minutes the jobs process enters scheduled runs that are missing.
