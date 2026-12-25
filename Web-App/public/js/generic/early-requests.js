// The app's first requests after a login, started while the page still checks the session: a signed-in
// page would otherwise ask for them only once the app's code has arrived and run.
import { api } from './api.js';

const _early = {
  /** @type {ReturnType<typeof askSettings> | null} */
  settings: null,
  /** @type {ReturnType<typeof askHousehold> | null} */
  household: null,
};

const askSettings = () => api('GET', '/v2/settings/raw');
const askHousehold = () => api('GET', '/v2/sets/household-members');

/** Starts them now; each answer is handed out once, any later call asks the server again. */
export function requestEarly() {
  _early.settings ??= askSettings();
  _early.household ??= askHousehold();
}

/** The account's settings (app-shell.js). */
export function earlySettings() {
  const started = _early.settings;
  _early.settings = null;
  return started ?? askSettings();
}

/** The household's accounts (account-locations.js). */
export function earlyHousehold() {
  const started = _early.household;
  _early.household = null;
  return started ?? askHousehold();
}
