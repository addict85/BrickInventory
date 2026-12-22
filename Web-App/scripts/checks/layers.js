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
  'setMarketValues',
  'profitLoss',
];

/** The sub-areas of src/account, from bottom to top: each imports only lower ones. Below all of them
 * sits the kernel (ACCOUNT_KERNEL); area.ts, index.ts and the side runs at the root sit above. */
const ACCOUNT_LAYERS = [
  'credentials',
  'session',
  'deviceAuth',
  'accesses',
  'accounts',
  'login',
  'registration',
  'admin',
];

/** Files at the root of src/account every sub-area may use: context, notices, lock and name rules. */
const ACCOUNT_KERNEL = ['context', 'readPort', 'accountNotice', 'accountLock', 'nameRules'];

/** Sub-areas with a facade of their own (`<sub>/area.ts`), so that no facade grows past the limit of
 * scripts/checks/check-facade-width.js. They share context and repositories with the root of their area;
 * the root's area.ts assembles them, the rest reaches each through its index.ts. */
const SUB_AREAS = {
  'src/catalog': ['bricklink', 'pieces'],
  'src/finances': ['alerts'],
  'src/images': ['misses'],
  'src/inventory': ['storage', 'trash'],
  'src/jobQueue': ['tracking', 'state', 'admin'],
  'src/management': ['setup'],
  'src/sets': ['csvImport', 'prices', 'instructions', 'changes'],
  'src/shares': ['views'],
};

module.exports = { LEVELS, FINANCE_LAYERS, ACCOUNT_LAYERS, ACCOUNT_KERNEL, SUB_AREAS };
