// The job queue under "Hintergrundarbeiten": counts per kind, the running and waiting jobs with
// their error, and the actions on them (cancel, run now, empty a kind).
import { genuine, registerActions } from '../core/registry.js';
import { html, joinHtml } from '../core/escaping.js';
import { api } from '../generic/api.js';
import { ico, byId, setHtml } from '../generic/dom.js';
import { fmtDate } from '../generic/format.js';
import { toast, showError } from '../generic/messages.js';
import { languageLocale, t, tText } from '../../i18n.js';
import { kindName, statusName } from './job-names.js';
import { viewState } from '../core/view-state.js';
import { textFromParts } from './text-parts.js';
import { confirmDelete } from '../generic/confirm-prompt.js';
/** @typedef {import('../../../frontend-types/contract').JobPause} QueuePause */
/** @typedef {import('../../../frontend-types/contract').Job} QueueJob */

/** A server error message in one sentence without networking knowledge; the original stays expandable for debugging.
 * @param {unknown} text */
function errorShort(text) {
  const s = String(text || '');
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|fetch failed|network|socket hang up/i.test(s))
    return tText('monitor.err.net');
  if (/timed? ?out|ETIMEDOUT|Zeitüberschreitung/i.test(s)) return tText('monitor.err.timeout');
  if (/\b429\b|rate.?limit|too many/i.test(s)) return tText('monitor.err.limit');
  if (/\b40[13]\b|unauthori[sz]ed|forbidden|api.?key|schlüssel/i.test(s)) return tText('monitor.err.auth');
  if (/\b404\b|not found/i.test(s)) return tText('monitor.err.missing');
  return tText('monitor.err.other');
}

/** @param {unknown} text */
function errorBox(text) {
  return html`<details class="error-box"><summary>${ico('warning')} ${errorShort(text)}</summary><code>${text}</code></details>`;
}

// Seven identical "start now" are indistinguishable for screen readers: the name names the kind too.
const button = (/** @type {string} */ action, /** @type {string} */ arg, /** @type {string} */ text, purpose = '') =>
  html`<button class="btn btn-secondary btn-sm" type="button" data-click="${action}"${genuine()} data-arg="${arg}"${purpose ? html` aria-label="${text}: ${purpose}"` : ''}>${text}</button>`;
/** Only when one kind has several open jobs: which one is the regular run, which one a retry.
 * @param {QueueJob} a @param {Set<string>} multiple */
function jobRole(a, multiple) {
  const open = a.status === 'pending' || a.status === 'running';
  if (!open || !multiple.has(a.type)) return '';
  if (a.scheduled) return tText('monitor.jobs.regular');
  return a.attempts > 1 || a.error_message ? tText('monitor.jobs.retry') : '';
}

/** @param {QueueJob} a @param {boolean} waiting @param {string} time */
function jobWhen(a, waiting, time) {
  if (waiting) return tText('monitor.jobs.waiting_bis', { time });
  if (a.status === 'pending') return tText(a.scheduled ? 'monitor.jobs.scheduled' : 'monitor.jobs.due', { time });
  return a.status === 'running' ? time : '';
}

/** @param {QueueJob} a @param {boolean} waiting */
function jobHint(a, waiting) {
  // Count and step side by side, as in the app: the catalog job names its file only in the parts.
  const status = [
    a.progress?.total ? `${Math.round(a.progress.done ?? 0)} / ${a.progress.total}` : '',
    textFromParts(a.progress?.parts),
  ]
    .filter(Boolean)
    .join(' · ');
  const shownError = a.error_message && (a.status === 'pending' || a.status === 'error');
  return joinHtml(
    [
      waiting && a.error_message ? html`<span class="mon-quiet">${a.error_message}</span>` : '',
      !waiting && shownError ? errorBox(a.error_message) : '',
      a.attempts > 1 && !waiting
        ? html`<span class="mon-quiet">${tText('monitor.jobs.attempt', { n: a.attempts, max: a.max_attempts })}</span>`
        : '',
      status ? html`<span class="mon-quiet">${status}</span>` : '',
    ],
    ' ',
  );
}

/** A row of the individual jobs. If a kind is open several times, the role at the name says which entry
 * is a retry and which is the regular run. @param {QueueJob} a @param {Set<string>} multiple */
const jobRow = (a, multiple) => {
  const role = jobRole(a, multiple);
  const time = fmtDate(a.status === 'running' ? a.started_at : a.due_at, 'when');
  // Postponed is not failed: the server says so (waiting), not the text of the reason.
  const waiting = a.status === 'pending' && a.waiting && !!a.due_at && new Date(a.due_at) > new Date();
  const when = jobWhen(a, waiting, time);
  const hint = jobHint(a, waiting);
  const action =
    a.status === 'pending' || a.status === 'running' ? button('cancelJob', a.id, tText('monitor.jobs.cancel')) : '';
  return html`<tr>
    <td><strong>${kindName(a.type)}</strong>${a.set_number ? html` <span class="mon-quiet">${a.set_number}</span>` : ''}${role ? html` <span class="mon-role">${role}</span>` : ''}</td>
    <td><span class="mon-state mon-${waiting ? 'waiting' : a.status}">${waiting ? tText('monitor.jobs.waiting') : statusName(a.status)}</span></td>
    <td>${when}</td>
    <td>${hint}</td>
    <td><div class="mon-buttons">${action}</div></td>
  </tr>`;
};

/**
 * Next due time and retries per kind; a job due later counts as planned.
 * @param {import('../../../frontend-types/api').ApiSuccess<'GET', '/v2/admin/job-queue'>['jobs']} jobs
 * @param {Record<string, Record<string, number>>} number
 */
function pendingCounts(jobs, number) {
  /** @type {Record<string, string>} */
  const next = {};
  /** @type {Record<string, number>} */
  const afterError = {};
  const now = Date.now();
  for (const a of jobs) {
    if (a.status !== 'pending') continue;
    if (a.due_at && (!next[a.type] || a.due_at < next[a.type])) next[a.type] = a.due_at;
    if (a.due_at && Date.parse(a.due_at) > now) {
      number[a.type] ||= {};
      number[a.type].planned = (number[a.type].planned || 0) + 1;
    }
    if (a.attempts > 1 || a.error_message) afterError[a.type] = (afterError[a.type] || 0) + 1;
  }
  return { next, afterError };
}

/** A waiting job due later is the next planned run, not open work.
 * @param {import('../../../frontend-types/api').ApiSuccess<'GET', '/v2/admin/job-queue'>} d the job queue */
function jobCounts(d) {
  /** @type {Record<string, Record<string, number>>} */
  const number = {};
  for (const row of d.summary) {
    number[row.type] ||= {};
    number[row.type][row.status] = row.count;
  }
  const { next, afterError } = pendingCounts(d.jobs, number);
  const kinds = Object.keys(number).sort((a, b) => kindName(a).localeCompare(kindName(b), languageLocale()));
  return { number, next, kinds, afterError };
}

const digit = (/** @type {number | undefined} */ n, cls = '') =>
  html`<span class="mon-digit${n ? html`${' '}${cls}` : ' null'}">${n || 0}</span>`;

/** @param {string[]} kinds @param {Record<string, Record<string, number>>} number
 * @param {Record<string, number>} afterError @param {Record<string, string>} next */
function jobKindsTable(kinds, number, afterError, next) {
  return html`<div class="tw"><table class="dt mon-table mon-kinds" aria-label="${tText('table.job_kinds')}">
      <thead><tr><th>${tText('monitor.col.kind')}</th><th class="number">${tText('monitor.col.open')}</th><th class="number">${tText('monitor.col.running')}</th><th class="number">${tText('monitor.col.error')}</th><th>${tText('monitor.col.next')}</th><th>${tText('monitor.col.actions')}</th></tr></thead>
      <tbody>${kinds.map(
        kind => html`<tr>
        <td>${kindName(kind)}</td>
        <td class="number">${digit(Math.max(0, (number[kind].pending || 0) - (number[kind].planned || 0)))}${afterError[kind] ? html`<span class="mon-quiet mon-extra">${tText('monitor.jobs.of_which_after_error', { n: afterError[kind] })}</span>` : ''}</td>
        <td class="number">${digit(number[kind].running, 'mon-running')}</td>
        <td class="number">${digit(number[kind].error, 'mon-error')}</td>
        <td>${next[kind] ? fmtDate(next[kind], 'when') : ''}</td>
        <td><div class="mon-buttons">${button('runJobKindNow', kind, tText('monitor.jobs.now'), kindName(kind))}${jobListState.clearable[kind] ? button('emptyJobKind', kind, tText('monitor.jobs.clear'), kindName(kind)) : ''}</div></td>
      </tr>`,
      )}</tbody></table></div>`;
}

/** The card "background jobs": per kind the numbers with "now" and "clear", below the individual
 * running, waiting and failed jobs (GET /api/v2/admin/jobs). */
export async function showJobs() {
  const el = byId('jobs-card');
  if (!el) return;
  // With the failed ones: the kinds table counts them, so the list must show their error.
  const d = await api('GET', '/v2/admin/job-queue?status=pending,running,error');
  if (!d?.success) {
    el.replaceChildren();
    return;
  }
  const { number, next, kinds, afterError } = jobCounts(d);
  // Emptying spares the regular scheduled run (src/jobQueue/repository/jobs.ts); the question names what goes.
  jobListState.clearable = Object.fromEntries(
    kinds.map(k => [
      k,
      Math.max(
        0,
        (number[k].pending || 0) - (d.jobs.some(a => a.type === k && a.status === 'pending' && a.scheduled) ? 1 : 0),
      ),
    ]),
  );
  const more = d.jobs.length - 40;
  const perKind = d.jobs.filter(a => a.status === 'pending' || a.status === 'running').map(a => a.type);
  const multiple = new Set(perKind.filter((kind, i) => perKind.indexOf(kind) !== i));
  const pause = (/** @type {QueuePause} */ p) =>
    t('monitor.jobs.pause', { kind: kindName(p.type), to: fmtDate(p.until_at, 'when'), reason: p.reason || '' });
  setHtml(
    el,
    html`
    <h2 class="mon-title" id="mon-t-jobs" tabindex="-1">${ico('list')}<span>${tText('monitor.jobs.title')}</span></h2>
    <p class="mon-hint">${tText('monitor.jobs.hint')}</p>
    ${d.job_process.running ? '' : html`<p class="mon-warning">${ico('warning')} ${tText('monitor.jobs.no_process')}</p>`}
    ${d.pauses.map(p => html`<p class="mon-quiet">${ico('pause')} ${pause(p)}</p>`)}
    ${d.image_demand ? html`<p class="mon-quiet">${tText('monitor.jobs.bildbedarf', { n: d.image_demand })}</p>` : ''}
    ${kinds.length ? jobKindsTable(kinds, number, afterError, next) : ''}
    ${
      d.jobs.length
        ? html`<details class="mon-single"${openSingle() ? ' open' : ''}>
      <summary class="mon-subtitle">${tText('monitor.jobs.single')} <span class="mon-quiet">(${d.jobs.length})</span></summary>
      <div class="tw"><table class="dt mon-table" aria-labelledby="mon-t-jobs">
      <thead><tr><th>${tText('monitor.col.job')}</th><th>${tText('monitor.col.state')}</th><th>${tText('monitor.col.time')}</th><th>${tText('monitor.col.hint')}</th><th>${tText('monitor.col.actions')}</th></tr></thead>
      <tbody>${d.jobs.slice(0, 40).map(a => jobRow(a, multiple))}</tbody></table></div>
      ${more > 0 ? html`<p class="mon-quiet">${tText('monitor.jobs.more', { n: more })}</p>` : ''}</details>`
        : html`<h3 class="mon-subtitle">${tText('monitor.jobs.single')}</h3><p class="mon-quiet">${tText('monitor.jobs.empty')}</p>`
    }`,
  );
}
const jobListState = viewState(() => ({
  /** Individual jobs: collapsed on the phone, otherwise open; a click applies until reloading. @type {boolean | null} */
  openSingle: null,
  /** Per kind the waiting jobs "clear" would remove, as of the last load. @type {Record<string, number>} */
  clearable: {},
}));
const openSingle = () =>
  jobListState.openSingle ?? !(typeof matchMedia === 'function' && matchMedia('(max-width: 640px)').matches);
if (typeof document !== 'undefined')
  document.addEventListener(
    'toggle',
    ev => {
      const d = ev.target;
      if (d instanceof HTMLDetailsElement && d.classList.contains('mon-single')) jobListState.openSingle = d.open;
    },
    true,
  );

/** @param {string} id */
async function cancelJob(id) {
  const d = await api('POST', `/v2/admin/job-queue/${encodeURIComponent(id)}/cancel`);
  if (!d?.success) showError(d);
  await showJobs();
}

/** @param {string} kind */
async function runJobKindNow(kind) {
  const d = await api('POST', `/v2/admin/job-queue/kind/${encodeURIComponent(kind)}/now`);
  if (!d?.success) showError(d);
  await showJobs();
}

/** @param {string} kind */
async function emptyJobKind(kind) {
  const n = jobListState.clearable[kind] ?? 0;
  const yes = await confirmDelete(
    tText('monitor.jobs.clear_title', { kind: kindName(kind) }),
    tText('monitor.jobs.clear_text', { n, kind: kindName(kind) }),
    'delete',
    { button: 'confirm.btn.empty' },
  );
  if (!yes) return;
  const d = await api('DELETE', `/v2/admin/job-queue/kind/${encodeURIComponent(kind)}`);
  if (d?.success) toast(tText('monitor.jobs.emptied', { n: d.removed }), 'success');
  else showError(d);
  await showJobs();
}

registerActions({ cancelJob, runJobKindNow, emptyJobKind });
