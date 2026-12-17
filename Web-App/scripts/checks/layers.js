// The layer order of the server, read by .dependency-cruiser.cjs (npm run deps).

/** From bottom to top: an area imports only areas of lower levels, areas of one level not each other. */
const LEVELS = [
  ['src/i18n'],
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
  ['src/catalogSync'],
  ['src/instructions'],
  ['src/finances'],
  ['src/inventory'],
  ['src/sets'],
  ['src/parts', 'src/minifigs', 'src/wanted', 'src/vouchers'],
  ['src/collection', 'src/management'],
  // A share's guest reads the purchases of a set through the collection.
  ['src/shares'],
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
