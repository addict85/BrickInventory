// Offline the installed app starts from the worker's copy; SERVICE_WORKER=0 removes an installed worker,
// so a broken one cannot outlive the operator's switch.

export function offlineStart() {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  if (document.documentElement.dataset.sw === 'off') {
    sw.getRegistrations().then(
      list => Promise.all(list.map(r => r.unregister())),
      () => undefined,
    );
    return;
  }
  const register = () =>
    sw.register('/sw.js', { scope: '/' }).catch(e => console.warn('[offline-start] not registered:', e));
  // After the page has loaded: installing fetches every chunk, which a first visit on a slow line would
  // otherwise download beside the ones it is waiting for.
  if (document.readyState === 'complete') register();
  else addEventListener('load', register, { once: true });
}
