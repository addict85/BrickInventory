// Startup work hands the main thread back between its steps: a tap, a paint or a dialog waits for one
// short step instead of the whole start, and no step grows into a long task on a slow phone.

/** Resolves in a later task; scheduler.yield() keeps the continuation ahead of other queued tasks. */
export function yieldToMain() {
  const scheduler = /** @type {{ scheduler?: { yield?: () => Promise<void> } }} */ (globalThis).scheduler;
  if (typeof scheduler?.yield === 'function') return scheduler.yield();
  return new Promise(resolve => setTimeout(resolve, 0));
}

/** Resolves once the next frame has been painted: the task after its animation frame. */
export function afterPaint() {
  return new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
}

/** Resolves when the main thread is idle, at the latest after `timeout` ms (without idle callbacks at once). */
export function whenIdle(timeout = 1000) {
  return new Promise(resolve => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(undefined), { timeout });
    else setTimeout(resolve, 0);
  });
}
