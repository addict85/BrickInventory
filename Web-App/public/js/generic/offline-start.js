// The installed app starts without network from the worker's copy of the start page (/sw.js,
// src/profile/serviceWorker.ts). With SERVICE_WORKER=0 the page carries data-sw="off" and removes
// an installed worker, so a broken one cannot outlive the operator's switch.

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
  sw.register('/sw.js', { scope: '/' }).catch(e => console.warn('[offline-start] not registered:', e));
}
