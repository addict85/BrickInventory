// A lower module opens a view above it through a target the view registers; an import would be a cycle.
// A target whose part has not loaded yet loads it first (on-demand.js), so the caller never waits itself.
import { loadPart, partOfTarget } from './on-demand.js';

/**
 * @typedef {object} Targets
 * @property {(setNumber: string) => unknown} setDetail     Set's detail dialog
 * @property {(name: string) => unknown} view                Tab or view from the user menu
 * @property {(type: string, id: string, colorId: number | string) => unknown} manualDetail  Detail of a captured part or figure
 * @property {(path: string) => unknown} settingsPath        Section of the settings named by its path in the address
 * @property {(source: 'rebrickable' | 'bricklink' | 'brickowl') => unknown} sourceSettings  A source's credentials in the settings
 * @property {() => unknown} setupWizard                     Setup wizard, opens only on a fresh installation
 * @property {() => unknown} setupStatus                     Status dialog of the setup, from the login page
 * @property {(formats: string[]) => unknown} barcodeScan    Camera scan into the add-set dialog
 * @property {() => unknown} showApp                         The app after a login (components/app-shell.js)
 */

/** @type {Partial<Targets>} */
const _targets = {};

/** @param {Partial<Targets>} part */
export function registerTarget(part) {
  Object.assign(_targets, part);
}

/**
 * @template {keyof Targets} K
 * @param {K} name
 * @param {Parameters<Targets[K]>} args
 */
export function jumpTo(name, ...args) {
  const target = /** @type {((...a: Parameters<Targets[K]>) => unknown) | undefined} */ (_targets[name]);
  if (target) return target(...args);
  const part = partOfTarget(name);
  if (!part) {
    console.warn('[targets] not registered:', name);
    return undefined;
  }
  return loadPart(part).then(() => {
    const loaded = /** @type {((...a: Parameters<Targets[K]>) => unknown) | undefined} */ (_targets[name]);
    if (!loaded) throw new Error(`[targets] part ${part} did not register ${name}`);
    return loaded(...args);
  });
}
