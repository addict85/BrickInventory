# ADR 0012: Contract first – Zod, OpenAPI, Kotlin

*[Deutsch](0012-contract-first-api.de.md) · English*

**Status:** accepted. **Scope:** `src/contract`, `scripts/generate/contract.js`, Android
`core-contract`.

## Decision

Every route is first described in the contract (`src/contract/*.ts`, Zod): path, access, input, response,
properties such as `conditional`, `precondition`, `legacy`. From it `npm run contract` generates
`docs/openapi-v2.json`, `frontend-types/contract.d.ts`, the Kotlin types and Retrofit interfaces
of the app and `shared/app-interface.json`; the CI is red if anything deviates afterwards. The router checks
the input against the contract and registers only routes listed there.

## Reasons

- Server, web interface and app read the same source; a field change breaks at generation, not in
  production.
- Zod is both a runtime check and a type; OpenAPI alone would only be a description.
- The generated Kotlin types spare hand-written DTOs in the app.

## Consequences

A new route starts with the contract entry, then `npm run contract`. Deprecated fields carry
`deprecated` and a `compat` entry; whole routes for old clients `legacy` with a sunset
([ADR 0006](0006-wire-names-outside-the-rule.md) for wire names).
