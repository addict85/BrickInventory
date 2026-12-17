// With storage blocked even reading `window.localStorage` throws; one unguarded access left a white page.

/** @param {'localStorage' | 'sessionStorage'} kind */
function store(kind) {
  /** @template T @param {(s: Storage) => T} f @param {T} otherwise @returns {T} */
  const using = (f, otherwise) => {
    try {
      return f(window[kind]);
    } catch (_) {
      return otherwise;
    }
  };
  return {
    /** @param {string} key @returns {string | null} */
    get: key => using(s => s.getItem(key), null),
    /** @param {string} key @param {string} value */
    set: (key, value) => using(s => s.setItem(key, value), undefined),
    /** @param {string} key */
    remove: key => using(s => s.removeItem(key), undefined),
    /** @returns {string[]} */
    keys: () => using(s => Object.keys(s), /** @type {string[]} */ ([])),
  };
}

/** Kept across visits, per browser. */
export const stored = store('localStorage');
/** Only this tab, gone when it closes. */
export const tabStored = store('sessionStorage');
