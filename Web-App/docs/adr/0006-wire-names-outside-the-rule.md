# ADR 0006: Wire fields outside the naming rule

*[Deutsch](0006-wire-names-outside-the-rule.de.md) · English*

**Status:** accepted, shrinks with API version 3. **Scope:** `src/contract`,
`scripts/generate/contract-naming.js`, `scripts/generate/contract-opaque.js`.

## Rule

Under `/api/v2` everything is English, fields `snake_case`, every field with a schema. `npm run contract`
aborts on a new `camelCase` field or a field without a schema (`z.unknown()`,
`record(…, unknown)`).

## Exceptions and where they are listed

The lists are stored as data in the tool, each entry with a reason, not in the documentation:

- **camelCase:** the exception list in `scripts/generate/contract-naming.js`. It contains only fields
  that the published app (its generated Kotlin types) decodes as a mandatory field, reads or
  sends, plus stored values (`isWarning` of the import results) and the BrickLink conditions
  `N`/`U`. An entry that no longer occurs in the contract is an error.
- **Without a schema:** `scripts/generate/contract-opaque.js` — only WebAuthn options and responses,
  `Diagnose` and the placeholder values `vars`.
- **Duplicate fields** (`currency`/`currency_code`, `total_value` next to `value_total`, `parts-list`
  next to `partslist-pdf`): `outdated()` marks them as `deprecated`. The Kotlin types then carry
  `@Deprecated(level = ERROR)`, `contract.d.ts` carries `@deprecated`, and `scripts/checks/check-deprecated.js`
  does not let the interface read them. The server sends them until API version 3
  (`compat.json`, `contract-outdated-fields`).

## Reasons

Server and app are updated together, but a published app keeps running until
`API_MIN_APP` excludes it. A renamed mandatory field would break it immediately.
