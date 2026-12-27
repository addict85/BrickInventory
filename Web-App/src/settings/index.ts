/** The area's public side: others import only from here, the cut below stays free to change. */
export { DESIGNS, SECRET_KEYS, checkedGlobalValue, isValidGlobalValue, isMasked } from './settings';
export { createSettings } from './area';
export { parseGlobal } from './registry';
export type { SettingsServices } from './area';
