// The shared state for reading: live bindings of state-store.js without its setters. Who may write
// is decided by dependency-cruiser (ui-state-writers): only views, entries and the few components
// that own a piece of it import the store; everything else sees the state change, never changes it.
export {
  loggedInAccount,
  accountCurrency,
  settingsSnapshot,
  gallerySets,
  openSet,
  lastImportAt,
} from './state-store.js';
/** @typedef {import('./state-store.js').Account} Account */
/** @typedef {import('./state-store.js').Tile} Tile */
