# ADR 0007: Row security with account proof, one connection per request

*[Deutsch](0007-row-security-with-account-proof.de.md) · English*

**Status:** accepted. **Scope:** `db/transaction.ts`, `src/infra/accountContext.ts`, `src/infra/area.ts`,
`postgres/app-role.sh`.

## Decision

Every table with account data has row-level security (`FORCE`). Whoever asks proves the account per
transaction in the database: a request with the plain text of its session or token
(`prove_account`), a job with `assert_account`, which only the jobs role may use. Work across all
accounts runs in a named system frame, each on a list with a reason
(`scripts/checks/system-frames.json`).

The read accesses of a request run together in one transaction on one connection
(`readTogether`). A `Promise.all` in it (for example `setList` in `src/sets/repository/sets.ts`) is not
parallel: `pg` queues the queries of one connection one after the other. That stays so.

## Reasons

- A forgotten `WHERE user_id = …` does not give out other accounts' rows; injected SQL cannot choose the
  account, because the proof needs a secret that only the request has.
- Several connections per request would mean one proof and one check before COMMIT per connection,
  more slots in the pool under load and read states from different points in time. The heavy read paths
  (set list, valuation) are fast enough thanks to stored states (`set_valuation`, `parts_summary`);
  there was no measurable gain from parallelism to set against this.

## Consequences

A service that works across all accounts enters `asSystem(…)` with a reason; `check-system-frames.js`
keeps the list. Whoever wants to parallelise a read path needs separate transactions with their own
proof and accepts different read states.
