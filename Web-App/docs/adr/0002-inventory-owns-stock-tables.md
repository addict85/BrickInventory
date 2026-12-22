# ADR 0002: `src/inventory` owns the stock tables

*[Deutsch](0002-inventory-owns-stock-tables.de.md) · English*

**Status:** accepted. **Scope:** `src/inventory`, `src/sets`, `src/parts`, `src/minifigs`.

## Decision

The tables `sets`, `parts`, `minifigs`, the purchases (`*_acquisitions`), the storage locations and the
trash belong to `src/inventory`, not to `src/sets`. `src/sets` owns only what concerns the set
alone: own instructions, number aliases and remembered barcodes.

## Reasons

These tables are one model: the quantity is derived from the purchases, parts and figures of a
set hang on its row with a foreign key and cascade, and storage location, trash,
version check and household view apply equally to all three. `inventory` therefore sits below
`sets`, `parts` and `minifigs` (`LEVELS` in `scripts/checks/layers.js`) and above `finances`, which
receives the stock via its read model.

## Consequences

Whoever looks for the table `sets` in `src/sets` finds it in `scripts/checks/table-owners.js`.
When a set is renumbered (`src/sets/renumber.ts`), every owner moves its rows
itself; the wanted list registers for this with `atAccountRenumbered` (`startup/wiring.ts`).
