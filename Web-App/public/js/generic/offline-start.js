// Offline the installed app and a share's guest page start from their worker's copy; SERVICE_WORKER=0 removes an installed worker,
// so a broken one cannot outlive the operator's switch.

/** @param {string} [script] @param {string} [scope] the pages it answers for */
export function offlineStart(script = '/sw.js', scope = '/') {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  if (document.documentElement.dataset.sw === 'off') {
    sw.getRegistrations().then(
      list => Promise.all(list.map(r => r.unregister())),
      () => undefined,
    );
    return;
  }
  sw.register(script, { scope }).catch(e => console.warn('[offline-start] not registered:', e));
}
