// Background work for admins: job worker status, catalog and image follow-ups, Brickset queue.
import { genuine, registerActions } from '../../core/registry.js';
import { locale, tText } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { ico, byId, setHtml, ifVisible } from '../../generic/dom.js';
import { fmtDate } from '../../generic/format.js';
import { toast, showError } from '../../generic/messages.js';
import { html } from '../../core/escaping.js';
import { confirmDelete } from '../../generic/confirm-prompt.js';
import { registerView } from '../../core/view-hooks.js';
import { viewState } from '../../core/view-state.js';
import { frameEmpty, frameFailed } from '../../components/view-frame.js';

const adminState = viewState(() => ({
  /** @type {ReturnType<typeof setInterval> | null} */
  jobPollTimer: null,
}));

/** Duration in the UI's own style ("1.5 s", "2 min 5 s"), not as "1.5s". @param {number | null | undefined} ms */
function formatDuration(ms) {
  if (!ms) return '';
  const num = (/** @type {number} */ n, digits = 0) =>
    n.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
  if (ms < 60000) return `${num(ms / 1000, 1)} s`;
  return `${num(Math.floor(ms / 60000))} min ${num(Math.floor((ms % 60000) / 1000))} s`;
}

/** The contract doesn't name the progress shape (PriceJobState.job is open); the service writes it this way.
 * @param {{ total?: number, current?: number, set?: string } | undefined} progress */
function showJobProgress(progress) {
  if (!progress) return;
  const pct = progress.total ? ((progress.current ?? 0) / progress.total) * 100 : 0;
  byId('job-progress-wrap').hidden = false;
  byId('job-prog-bar').style.width = pct + '%';
  byId('job-prog-txt').textContent = `${progress.current}/${progress.total}`;
  byId('job-status-detail').textContent = progress.set ? tText('monitor.current', { set: progress.set }) : '';
}

/** The last run with its result, or the wait for the first one. @param {import('../../../../frontend-types/api').ApiSuccess<'GET', '/v2/admin/job-status'>['job']} j */
function showLastJobRun(j) {
  const dot = byId('job-dot');
  const stxt = byId('job-status-txt');
  const sdet = byId('job-status-detail');
  const nextRun = j.next_run ? `${tText('monitor.next_run')} ${fmtDate(j.next_run, 'when')}` : '';
  if (!j.last_run) {
    dot.dataset.state = 'idle';
    stxt.textContent = tText('monitor.waiting_first');
    sdet.textContent = nextRun;
    return;
  }
  dot.dataset.state = j.last_errors > 0 ? 'warn' : 'ok';
  stxt.textContent = tText('monitor.last_run_at', { time: fmtDate(j.last_run, 'datetime') });
  const parts = [];
  if (j.last_updated) parts.push(`${j.last_updated} ${tText('common.updated')}`);
  if (j.last_errors) parts.push(tText('monitor.errors_n', { n: j.last_errors }));
  if (j.last_duration) parts.push(formatDuration(Number(j.last_duration)));
  sdet.textContent = parts.join(' · ') + (nextRun ? ` · ${nextRun}` : '');
}

async function pollJobStatus() {
  const d = await api('GET', '/v2/admin/job-status');
  if (!d.success) return;
  const j = d.job;
  const dot = byId('job-dot');
  const btn = byId('btn-job-trigger');
  btn.disabled = !!j.running;
  if (j.running) {
    dot.dataset.state = 'running';
    byId('job-status-txt').textContent = tText('monitor.job_running');
    showJobProgress(/** @type {{ total?: number, current?: number, set?: string } | undefined} */ (j.progress));
    // Every 5 s, not 2: a price run over hundreds of sets lasts minutes, and each poll costs a budget unit.
    nextJobPoll(5000);
    return;
  }
  byId('job-progress-wrap').hidden = true;
  showLastJobRun(j);
  nextJobPoll(30000);
}
/** Fast while the price run is active; polling rests in a hidden tab (ifVisible). @param {number} ms */
function nextJobPoll(ms) {
  if (adminState.jobPollTimer) clearTimeout(adminState.jobPollTimer);
  const timer = setTimeout(() => ifVisible(() => adminState.jobPollTimer === timer && pollJobStatus()), ms);
  adminState.jobPollTimer = timer;
}

/** @param {HTMLButtonElement} btn */
async function triggerCsvSync(btn) {
  btn.disabled = true;
  btn.textContent = tText('monitor.starting');
  const d = await api('POST', '/v2/admin/trigger-csv-sync');
  if (d?.success) {
    toast(tText('monitor.sync_started'), 'success');
    btn.textContent = tText('monitor.started');
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = tText('monitor.sync_now');
    }, 5000);
  } else {
    showError(d);
    btn.disabled = false;
    btn.textContent = tText('monitor.sync_now');
  }
}

/**
 * Queue all missing catalog images. The server only enqueues and fetches throttled in the background; the
 * response therefore names jobs, not images — "done" would be misleading over hours of runtime.
 */
/** @param {HTMLButtonElement} btn */
async function queueCatalogImages(btn) {
  btn.disabled = true;
  btn.textContent = tText('monitor.starting');
  // The contract doesn't name these numbers (GenericAdminResponse); the service supplies them this way.
  const d =
    /** @type {{ success?: boolean, error?: string, pending?: number, skipped?: number, discarded?: number, duration_minutes?: number } | null} */ (
      await api('POST', '/v2/admin/catalog-images')
    );
  if (d?.success) {
    // Name both numbers: what's pending AND what was already done. Without the second, a "0 images
    // queued" would look like a failure, even though it's the best possible message — everything's there.
    const n = (d.pending ?? 0).toLocaleString(locale());
    const done = d.skipped ?? 0;
    const parts = [
      done > 0
        ? tText('monitor.catalog_images_queued_skipped', { n, done: done.toLocaleString(locale()) })
        : tText('monitor.catalog_images_queued', { n }),
    ];
    // Only name retried failures and the estimated duration when there's something to name — otherwise
    // the message grows by two zeros.
    if (d.discarded && d.discarded > 0)
      parts.push(tText('monitor.catalog_images_retried', { n: d.discarded.toLocaleString(locale()) }));
    if (d.duration_minutes && d.duration_minutes > 0)
      parts.push(tText('monitor.catalog_images_eta', { n: d.duration_minutes.toLocaleString(locale()) }));
    toast(parts.join(' · '), 'success');
    setHtml(btn, ico('ok'));
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = tText('monitor.catalog_images');
    }, 5000);
  } else {
    showError(d);
    btn.disabled = false;
    btn.textContent = tText('monitor.catalog_images');
  }
}

/** @param {HTMLButtonElement} btn */
async function redownloadMissingImages(btn) {
  btn.disabled = true;
  btn.textContent = tText('monitor.starting');
  const d = await api('POST', '/v2/admin/redownload-missing-images');
  if (d?.success) {
    toast(tText('monitor.redownload_started'), 'success');
    setHtml(btn, ico('ok'));
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = tText('monitor.redownload_missing');
    }, 5000);
  } else {
    showError(d);
    btn.disabled = false;
    btn.textContent = tText('monitor.redownload_missing');
  }
}

/** @param {HTMLButtonElement} btn */
async function reimportMissingInstructions(btn) {
  btn.disabled = true;
  btn.textContent = tText('common.loading');
  const d = await api('POST', '/v2/admin/reimport-instructions');
  if (d?.success) {
    toast(tText('monitor.enqueued', { n: d.enqueued }), 'success');
    btn.textContent = tText('monitor.enqueued_short', { n: d.enqueued });
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = tText('monitor.import_missing');
    }, 4000);
  } else {
    showError(d);
    btn.disabled = false;
    btn.textContent = tText('monitor.import_missing');
  }
}

/** @param {HTMLButtonElement} btn */
async function toggleBricksetQueue(btn) {
  const panel = byId('brickset-queue-panel');
  if (!panel) return;
  if (!panel.hidden) {
    panel.hidden = true;
    const lbl = btn.querySelector('span') || btn;
    lbl.textContent = tText('monitor.show');
    return;
  }
  btn.textContent = tText('common.loading');
  await loadBricksetQueue();
  btn.textContent = tText('monitor.collapse');
}

/** Without toggling, so retry and delete can reload the list instead of collapsing it. */
async function loadBricksetQueue() {
  const panel = byId('brickset-queue-panel');
  if (!panel) return;
  const d = await api('GET', '/v2/admin/brickset-queue');
  panel.hidden = false;
  if (frameFailed(panel, d, { again: 'loadBricksetQueue', title: tText('monitor.load_error') })) return;
  if (!d.entries?.length) {
    frameEmpty(panel, { ico: 'list', titleKey: 'monitor.no_entries', compact: true });
    return;
  }
  setHtml(
    panel,
    html`
    <div class="overline">${tText('monitor.queue_entries', { n: d.count })}</div>
    <div class="job-error-list">
      ${d.entries.map(
        e => html`
        <div class="job-error-item" id="bsq-${e.set_number}">
          <div class="grow min-w-0">
            <div class="fw-600">${e.set_number}${e.name ? html` — ${e.name}` : ''}</div>
            <div class="text-mut space-top-015">${tText('monitor.attempt', { a: e.attempts, r: e.retry_after })}</div>
            ${
              e.last_error
                ? html`
            <details class="space-top-025">
              <summary class="job-error-toggle">${tText('monitor.show_last_error')}</summary>
              <div class="job-error-text">${e.last_error}</div>
            </details>`
                : ''
            }
          </div>
          <div class="job-error-actions">
            <button class="btn btn-secondary btn-sm btn-compact"
              data-click="retryBricksetQueueEntry" data-arg="${e.set_number}" data-self="1">${ico('refresh')}</button>
            <button class="btn btn-danger btn-sm btn-compact"
              data-click="deleteBricksetQueueEntry"${genuine()} data-arg="${e.set_number}" data-self="1">${ico('delete')}</button>
          </div>
        </div>`,
      )}
    </div>`,
  );
  panel.hidden = false;
}

/** The element first: with data-self="1" the dispatcher passes the button first. */
/** @param {HTMLButtonElement} btn @param {string} setNumber */
async function retryBricksetQueueEntry(btn, setNumber) {
  btn.disabled = true;
  setHtml(btn, ico('clock'));
  const d = await api('POST', `/v2/admin/brickset-queue/${setNumber}/retry`);
  if (d?.success) {
    setHtml(btn, ico('ok'));
    toast(tText('monitor.retrying', { set: setNumber }), 'success');
    // Redraw the queue — retry_after and the attempt counter have changed. Before, the entry stayed with
    // its old values, which looked like a click with no effect.
    loadBricksetQueue();
    setTimeout(() => {
      btn.disabled = false;
      setHtml(btn, ico('refresh'));
    }, 3000);
  } else {
    btn.disabled = false;
    setHtml(btn, ico('refresh'));
    toast(tText('monitor.retry_error'), 'error');
  }
}

// Same order as retryBricksetQueueEntry above — element first.
/** @param {HTMLButtonElement} btn @param {string} setNumber */
async function deleteBricksetQueueEntry(btn, setNumber) {
  const yes = await confirmDelete(
    tText('monitor.bsq_delete_title'),
    tText('monitor.bsq_delete_text', { set: setNumber }),
    'delete',
    { button: 'confirm.btn.remove' },
  );
  if (!yes) return;
  const row = byId(`bsq-${setNumber}`);
  row?.classList.add('is-pending');
  btn.disabled = true;
  setHtml(btn, ico('clock'));
  const d = await api('DELETE', `/v2/admin/brickset-queue/${setNumber}`);
  if (d?.success) {
    if (row) row.remove();
    toast(tText('monitor.removed_fallback', { set: setNumber }), 'success');
  } else {
    row?.classList.remove('is-pending');
    btn.disabled = false;
    setHtml(btn, ico('delete'));
    showError(d);
  }
}

byId('btn-job-trigger').onclick = async () => {
  const d = await api('POST', '/v2/admin/trigger-price-job');
  if (d.success && d.started) {
    toast(tText('monitor.job_started'), 'info');
    setTimeout(pollJobStatus, 1000);
  } else if (d.success && !d.started) toast(tText('monitor.job_already'), 'info');
  else showError(d);
};

// ── Register handlers with the dispatcher (see js/core/registry.js) ──────────────
registerActions({
  loadBricksetQueue,
  deleteBricksetQueueEntry,
  redownloadMissingImages,
  queueCatalogImages,
  reimportMissingInstructions,
  retryBricksetQueueEntry,
  toggleBricksetQueue,
  triggerCsvSync,
});

/** Stop the running job-status poll (tab switch). */
function stopJobPolling() {
  if (adminState.jobPollTimer) clearTimeout(adminState.jobPollTimer);
  adminState.jobPollTimer = null;
}

// The job status polls only while the monitor tab is open.
registerView('monitor', {
  open: () => {
    stopJobPolling();
    pollJobStatus();
  },
  leave: stopJobPolling,
});
