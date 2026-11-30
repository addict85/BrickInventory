// The layer order of the server, read by .dependency-cruiser.cjs and the tests that compare it with
// docs/architecture.md and the tree.

/** From bottom to top: an area imports only areas of lower levels (docs/architecture.md, "Rangfolge"). */
const LEVELS = [
  ['src/infra'],
  ['src/contract'],
  ['src/http'],
  ['db', 'clients'],
  ['src/throttle'],
  ['src/settings'],
  ['src/mail'],
  ['src/jobQueue'],
  ['src/externalSources'],
  ['src/household', 'src/devices', 'src/factors'],
  ['src/account'],
  ['src/images', 'src/profile'],
  ['src/idempotency', 'src/catalog'],
  ['src/finances'],
  ['src/inventory'],
  ['src/sets'],
  ['src/parts', 'src/minifigs', 'src/wanted', 'src/vouchers'],
  ['src/collection', 'src/management'],
  ['src/services.ts'],
  ['jobs', 'routes'],
  ['startup'],
  ['server.ts'],
];

/** The finance calculation stacks in one direction; a reach upwards closes a load cycle. */
const FINANCE_LAYERS = [
  'condition',
  'queries',
  'blLookup',
  'prices',
  'piecePrices',
  'valuation',
  'pieceValuation',
  'profitLoss',
];

module.exports = { LEVELS, FINANCE_LAYERS };
