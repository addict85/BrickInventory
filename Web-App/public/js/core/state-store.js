// State that several views read. It lives in its own module at the very bottom, so that no view
// has to import another just to get at it. Readers import core/state.js; the setters stay here, and
// .dependency-cruiser.cjs (ui-state-writers) names who may import them.
import { setNumbersCurrency } from '../../i18n.js';

/**
 * @typedef {object} Account
 * @property {number} id
 * @property {string} username
 * @property {boolean} isAdmin
 * @property {boolean} [mustChangePassword]
 */

/** The logged-in account; null without a login. @type {Account & Record<string, unknown> | null} */
export let loggedInAccount = null;
/** Currency from the settings; the default (CHF, as currencies.js) as long as they are not loaded. */
export let accountCurrency = 'CHF';
/** The settings from /v2/settings/raw (settings). @type {Record<string, string> | null} */
export let settingsSnapshot = null;
/**
 * A set of the gallery: the row from /v2/sets, with the tile's numbers computed by the server.
 * @typedef {import('../../../frontend-types/contract').SetItem} Tile
 */
/** The loaded sets of the gallery. @type {Tile[]} */
export let gallerySets = [];
/** The set in the detail dialog; null when it is closed. @type {Tile | null} */
export let openSet = null;
/** Timestamp (ms) of the last set import; the order display waits briefly after it. */
export let lastImportAt = 0;

/** @param {typeof loggedInAccount} v */
export function setAccount(v) {
  loggedInAccount = v;
}
/** @param {string} v */
export function setAccountCurrency(v) {
  accountCurrency = v;
  setNumbersCurrency(v);
}
/** @param {typeof settingsSnapshot} v */
export function setSettingsSnapshot(v) {
  settingsSnapshot = v;
}
/** @param {Tile[]} v */
export function setGallerySets(v) {
  gallerySets = v;
}
/** @param {Tile | null} v */
export function setOpenSet(v) {
  openSet = v;
}
/** @param {number} v */
export function setLastImportAt(v) {
  lastImportAt = v;
}
