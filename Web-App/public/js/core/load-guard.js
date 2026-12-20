// Discards late responses: each rebuild of a list starts a new generation. A response from an
// older one would arrive after a filter change and overwrite the newer list. The guard also aborts the
// older fetches, so a typed search does not leave one request per keystroke running on the server.

/** A counter per list; `whenCurrent()` only resolves with responses from the running generation. */
export function loadGuard() {
  let generation = 0;
  /** @type {AbortController | null} */
  let controller = null;
  return {
    /** Starts a rebuild; fetches of older generations are aborted and no longer count. */
    start: () => {
      controller?.abort();
      controller = null;
      return ++generation;
    },
    /** The generation a fetch starts in right now. */
    current: () => generation,
    /** @param {number} g */
    isCurrent: g => g === generation,
    /** The signal for a fetch of the running generation: the next start() aborts it. */
    signal: () => {
      controller ??= new AbortController();
      return controller.signal;
    },
    /**
     * Waits for the fetch; undefined if a rebuild has started meanwhile.
     * @template T
     * @param {Promise<T>} fetch_
     * @returns {Promise<T | undefined>}
     */
    async whenCurrent(fetch_) {
      const g = generation;
      const d = await fetch_;
      return g === generation ? d : undefined;
    },
  };
}
