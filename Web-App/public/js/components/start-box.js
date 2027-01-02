// The startup box in front of the app: server startup progress and whether the session is still valid. Both
// show their reason in the same box above the startup scaffold.
import { tText } from '../../i18n.js';
import { apiRaw } from '../generic/api.js';
import { byId } from '../generic/dom.js';
import { viewState } from '../core/view-state.js';
import { textFromParts } from './text-parts.js';
import { fmtPct } from '../generic/format.js';

/** The static startup scaffold from index.html gives way once login, app or startup progress show up. */
export function removeStartupScaffold() {
  byId('start-skeleton')?.remove();
}

/** Main bar of the startup screen. @param {NonNullable<Awaited<ReturnType<typeof startupStatus>>>} s the startup status */
function showStartupMain(s) {
  const pct = s.total > 0 ? Math.round((s.progress / s.total) * 100) : 0;
  const stepEl = byId('startup-step');
  const barEl = byId('startup-bar');
  const pctEl = byId('startup-pct');
  if (stepEl) stepEl.textContent = textFromParts(s.step_parts) || tText('startup.loading');
  if (barEl) barEl.style.width = pct + '%';
  if (pctEl) pctEl.textContent = fmtPct(pct, { sign: false, places: 0 });
}

/** Sub bar: a percentage in the sub-status fills it, any other text stands in place of the number.
 * @param {{ step_parts?: { code: string, values?: Record<string, string | number> }[], sub?: string | null }} s */
function showStartupSub(s) {
  const subVal = s.sub || '';
  const subWrap = byId('startup-sub-wrap');
  const subLabel = byId('startup-sub-label');
  if (!subWrap) return;
  subWrap.hidden = !subVal;
  if (subLabel) subLabel.hidden = !subVal;
  if (!subVal) return;
  const subBar = byId('startup-sub-bar');
  const subPctEl = byId('startup-sub-pct');
  const subEl = byId('startup-sub');
  // The server writes "42%" or "42 %" depending on its sentence; the number is shown in the UI's form.
  const subPct = subVal.match(/(\d+)\s*%/);
  if (subBar) subBar.style.width = subPct ? subPct[1] + '%' : '0%';
  if (subPctEl) subPctEl.textContent = subPct ? fmtPct(Number(subPct[1]), { sign: false, places: 0 }) : subVal;
  if (subEl) subEl.textContent = textFromParts(s.step_parts);
}

/** One status poll; null while the server has no status yet. */
async function startupStatus() {
  const r = await apiRaw('GET', '/v2/startup-status?_=' + Date.now(), {
    cache: 'no-store',
    headers: { 'Cache-Control': 'no-cache' },
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

/** Only show progress once the server is actually still starting up. @param {HTMLElement | null} ss */
function showStartupScreen(ss) {
  if (ss?.hidden) {
    removeStartupScaffold();
    ss.hidden = false;
  }
}

/**
 * Shows the state; @returns whether waiting ends (ready, or stalled).
 * @param {NonNullable<Awaited<ReturnType<typeof startupStatus>>>} s
 * @param {HTMLElement | null} ss
 * @param {{ sig: string, changedAt: number }} progress
 * @param {number} stallMs
 */
function startupOver(s, ss, progress, stallMs) {
  // Ready while the progress screen never showed: its texts would only cost building the first number format.
  if (s.ready && ss?.hidden !== false) return true;
  showStartupMain(s);
  showStartupSub(s);
  // Detect progress: once step, percent or sub-status change, startup counts as active and the stall
  // timer resets.
  const sig = `${JSON.stringify(s.step_parts)}|${s.progress}|${s.total}|${s.sub || ''}`;
  if (sig !== progress.sig) {
    progress.sig = sig;
    progress.changedAt = Date.now();
  }
  if (s.ready) return true;
  showStartupScreen(ss);
  if (Date.now() - progress.changedAt <= stallMs) return false;
  console.warn('[startup] stalled — no progress');
  return true;
}

/** Polls until the server has started; true if the first answer already said ready. */
export async function waitForStartup() {
  const ss = byId('startup-screen');
  // No overall timeout: a fresh import can take many minutes. Give up only when progress stops changing.
  const STALL_TIMEOUT = 180000; // 3 min without any status change → give up
  const progress = { sig: '', changedAt: Date.now() };
  let attempts = 0;
  // If the server does not answer at all, the page says so after six seconds and offers a retry instead of
  // a grey scaffold forever; the poll keeps running regardless.
  let errorSince = 0;
  /** @type {() => void} */
  let retryNow = () => {};
  const button = byId('start-again');
  if (button) button.onclick = () => retryNow();
  const onOnline = () => retryNow();
  addEventListener('online', onOnline);
  while (true) {
    attempts++;
    try {
      const s = await startupStatus();
      errorSince = 0;
      showOffline(false);
      if (!s) {
        await new Promise(r => setTimeout(r, 600));
        continue;
      }
      if (startupOver(s, ss, progress, STALL_TIMEOUT)) break;
    } catch (e) {
      console.warn('[startup] poll error:', e instanceof Error ? e.message : e);
      errorSince ||= Date.now();
      showPollFailure(errorSince);
    }
    await new Promise(r => {
      retryNow = () => r(undefined);
      setTimeout(r, errorSince ? 2000 : 600);
    });
  }
  removeEventListener('online', onOnline);
  showOffline(false);
  if (ss) ss.hidden = true;
  return attempts === 1;
}

/** Without network the card shows at once; an unreachable server only after six seconds, since a
 * restart is over by then. @param {number} errorSince */
function showPollFailure(errorSince) {
  if (deviceOffline()) showOffline(true, deviceOfflineTexts());
  else if (Date.now() - errorSince >= 6000) showOffline(true);
}

/** The browser knows when the device itself has no network; then the reason is clear without waiting. */
function deviceOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** Without the server the session cannot be checked, and no list may show before it is: the copies the worker keeps
 * for an open app (src/profile/serviceWorker.ts) could be another account's. The card says so. */
function deviceOfflineTexts() {
  return { title: tText('startup.device_offline_title'), text: tText('startup.device_offline_text') };
}
/**
 * Startup progress and the unresolved session share the box, so each caller sets its own texts.
 * @param {boolean} on @param {{ title?: string, text?: string }} [o]
 */
export function showOffline(on, o = {}) {
  const el = byId('start-offline');
  if (!el) return;
  if (on) {
    byId('start-offline-title').textContent = o.title || tText('startup.offline_title');
    byId('start-offline-text').textContent = o.text || tText('startup.offline_text');
  }
  if (el.hidden === on) el.hidden = !on;
}

/** The session check, with Retry-After: api() does not pass the response headers through.
 * @returns {Promise<{ d: import('../../../frontend-types/api').ApiResponse<'GET', '/v2/auth/me'>, waitSec: number }>} */
export async function checkSession() {
  try {
    const r = await apiRaw('GET', '/v2/auth/me', { cache: 'no-store' });
    let d = null;
    try {
      d = await r.json();
    } catch (_) {
      console.warn('[auth/me] response is not JSON (status ' + r.status + ')');
    }
    const error = r.ok ? '' : tText('api.server_error', { status: r.status });
    return { d: { error, ...d, status: r.status }, waitSec: Number(r.headers.get('Retry-After')) || 0 };
  } catch (_) {
    return { d: { success: false, error: tText('api.unreachable'), networkError: true, status: 0 }, waitSec: 0 };
  }
}

const startBoxState = viewState(() => ({
  /** @type {ReturnType<typeof setInterval> | undefined} */
  sessionTimer: undefined,
  /** @type {(() => void) | undefined} */
  onOnline: undefined,
}));
/**
 * Startup scaffold with reason and "retry", while it's still open whether the session is valid. Throttled,
 * the next attempt waits out the server's deadline: an earlier version only counted again against the budget.
 * @param {{ error?: unknown, status?: number }} d @param {number} waitSec @param {() => unknown} retry
 */
export function sessionUnresolved(d, waitSec, retry) {
  clearInterval(startBoxState.sessionTimer);
  if (startBoxState.onOnline) removeEventListener('online', startBoxState.onOnline);
  let remaining = d.status === 429 ? Math.max(5, waitSec || 60) : 15;
  // Throttled, the server's message names minutes while the box counts seconds: two time statements for
  // the same wait. Then only the counter shows, under a title that names the reason.
  const throttled = d.status === 429;
  // One sentence and the countdown; the status code only as a small detail for whoever reports it.
  const title = throttled ? 'startup.throttled_title' : d.status ? 'startup.session_open' : 'startup.offline_title';
  const code = !throttled && d.status ? ` ${tText('startup.error_code', { code: d.status })}` : '';
  const render = () => {
    if (!d.status && deviceOffline()) {
      const o = deviceOfflineTexts();
      showOffline(true, { ...o, text: `${o.text} ${tText('startup.next_attempt', { seconds: remaining })}` });
      return;
    }
    showOffline(true, {
      title: tText(title),
      text: throttled
        ? tText('startup.throttled_text', { seconds: remaining })
        : `${tText('startup.session_open_text')} ${tText('startup.next_attempt', { seconds: remaining })}${code}`,
    });
  };
  // The returning network answers sooner than the countdown; timer, button and event share one attempt.
  const retryAgain = () => {
    clearInterval(startBoxState.sessionTimer);
    removeEventListener('online', retryAgain);
    retry();
  };
  startBoxState.onOnline = retryAgain;
  addEventListener('online', retryAgain);
  render();
  byId('start-again').onclick = retryAgain;
  startBoxState.sessionTimer = setInterval(() => {
    if (--remaining <= 0) retryAgain();
    else render();
  }, 1000);
}
