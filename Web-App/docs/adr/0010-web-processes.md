# ADR 0010: One image, separate roles, several web processes possible

*[Deutsch](0010-web-processes.de.md) · English*

**Status:** accepted. **Scope:** `server.ts`, `src/infra/processWide.ts`, `db/pgNotify.ts`.

## Decision

One image runs as `ROLE=web` (HTTP) or `ROLE=jobs` (jobs); `both` only in development.
The web process holds no state that a second web process would need to know: sessions, throttles,
idempotency and valuations live in PostgreSQL, notifications go via `LISTEN/NOTIFY`.
The standard installation starts one web process; several behind a reverse proxy are intended.

## Reasons

- A small installation needs one process; a larger one scales without a code change.
- Process-wide state is the most common cause of bugs that only appear with two instances;
  it is therefore forbidden (`biome/server-bans.grit`) or names its reason in `REASONS`
  (`src/infra/processWide.ts`, for example caches that only save work).
- Jobs need different privileges from requests (`assert_account`, system role); separate roles
  keep the privileges of the web process small.

## Consequences

A new in-process cache must stay correct without synchronisation or go through the database.
Strong ETags (`listTag`) are equal across instances because they depend only on the content.
