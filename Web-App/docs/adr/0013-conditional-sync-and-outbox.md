# ADR 0013: Conditional lists and batched outbox for the offline app

*[Deutsch](0013-conditional-sync-and-outbox.de.md) · English*

**Status:** accepted. **Scope:** `src/http/conditionalList.ts`, `routes/api/outbox.ts`,
`src/idempotency`, Android `core-data-sync`, `core-offline`.

## Decision

The app keeps its lists offline. Lists with `conditional` in the contract carry a strong ETag of their
body; an `If-None-Match` with this tag gets `304` without a body. Changes made offline
are collected by the app in an outbox and sent batched to `POST /api/v2/outbox/batch`. Every entry
runs like its single request: the same contract check, the same handler, `If-Match` with the version
of the entry and an `Idempotency-Key`.

## Reasons

- An unchanged list costs neither transfer nor decoding and writing on the device.
- The tag depends only on the content and is therefore equal across several web processes
  ([ADR 0010](0010-web-processes.md)); a timestamp or counter would have to be synchronised.
- A batch saves connection set-up and battery after a long offline period; the idempotency key
  makes a retry after an abort harmless, and `If-Match` prevents an old offline change from
  overwriting a newer one (`409` with the current state).

## Consequences

Only the routes named in `OUTBOX_ROUTES` can be batched. A new offline change needs an
entry there and a `precondition` in the contract.
