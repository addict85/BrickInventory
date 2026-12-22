// The worker keeps the last lists so the collection stays readable offline (src/profile/serviceWorker.ts).
// They belong to one session: whenever a session starts or ends, the copy goes.

/** The worker's data cache; the same name as DATA_CACHE in serviceWorker.ts. */
const DATA_CACHE = 'bim-data';

/** Drops the kept lists; the worker is told too, so an answer still on its way is not stored afterwards. */
export function clearOfflineData() {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: 'bim-clear-data' });
  } catch {
    // Without a worker there is nothing to tell.
  }
  if (typeof caches === 'undefined') return Promise.resolve(false);
  return caches.delete(DATA_CACHE).catch(() => false);
}

/** Answers the worker gave from its copy carry this header: the page then counts as offline. @param {Response} res */
export const fromOfflineCopy = res => res.headers?.get?.('x-offline-copy') === '1';
