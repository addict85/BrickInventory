// Both sides of the monitoring together: the list of services and the log window.
import { registerActions } from '../core/registry.js';
import { asHtml, html } from '../core/escaping.js';
import { api, apiData } from '../generic/api.js';
import { ico, byId, setHtml, ifVisible } from '../generic/dom.js';
import { fmtDate } from '../generic/format.js';
import { reportAtField, toast, showError } from '../generic/messages.js';
import { fieldError } from '../generic/form.js';
import { LANG, locale, t, tText } from '../../i18n.js';
import { showJobs } from './job-list.js';
import { viewState } from '../core/view-state.js';
import { textFromParts } from './text-parts.js';
/** @typedef {import('../../../frontend-types/contract').JobPause} QueuePause */
/** @typedef {import('../../../frontend-types/contract').Job} QueueJob */
/** @typedef {import('../../../frontend-types/contract').JobStatus} JobStatus */
const monitorState = viewState(() => ({
  /** Timer of the job list while the tab is open. @type {ReturnType<typeof setTimeout> | null} */
  monitorTimer: null,
  /** Counts the runs: a response after stopping schedules no new round. */
  monitorRun: 0,
}));

// What logviewer.js writes at runtime, e.g. the changing label of the auto button.
const WINDOW_TEXTS = ['common.loading', 'common.network_error', 'log.none_found', 'log.entries'].concat(
  ['log.auto', 'log.stop', 'log.level.info', 'log.level.warn', 'log.level.error', 'log.more_rows'],
  ['log.more_rows_one'],
);

/** @param {'info' | 'warn' | 'error'} level @param {string} char @param {boolean} on */
function levelsButton(level, char, on) {
  return html`<button type="button" class="lvbtn ${level}-btn${on ? ' active' : ''}" id="btn-${level}" data-click="toggleLevel" data-arg="${level}" aria-pressed="${String(on)}"><span aria-hidden="true">${char}</span> ${tText(`log.level.${level}`)}</button>`;
}

function openLogViewer() {
  const win = window.open('', '_blank', 'width=1200,height=750,resizable=yes,scrollbars=yes');
  if (!win) {
    toast(tText('popup.blocked'), 'error');
    return;
  }
  const base = window.location.origin;

  // The time spans as data: the label stands there once, in the user's language.
  const spans = [15, 30, 60, 360, 1440, 2880].map(min => {
    const text =
      min < 60 ? t('log.minutes_n', { n: min }) : min === 60 ? t('log.hour_1') : t('log.hours_n', { n: min / 60 });
    return html`<option value="${min}">${text}</option>`;
  });

  // The window follows the app's theme and light/dark; werkbank is dark without a variant.
  const root = document.documentElement;
  const design = root.getAttribute('data-theme') || '';
  const dark = root.hasAttribute('data-dark') || design === 'werkbank';
  const version = window.__APP_VERSION || Date.now();
  const texts = JSON.stringify(Object.fromEntries(WINDOW_TEXTS.map(k => [k, tText(k)])));
  const head = html`<head><meta charset="UTF-8"><title>${tText('log.title')}</title><link rel="stylesheet" href="/tokens.css?v=${version}"><link rel="stylesheet" href="/logviewer.css?v=${version}"></head>`;
  const toolbar = html`<div class="toolbar"><label class="vh" for="period">${tText('log.period')}</label><select id="period" data-change="loadLogs">${spans}</select><span class="sep">|</span>${levelsButton('info', '\u2139', false)}${levelsButton('warn', '\u26A0', true)}${levelsButton('error', '\u2716', true)}<span class="sep">|</span><input id="search" type="search" aria-label="${tText('log.search')}" placeholder="${tText('log.search')}" data-input="renderLogs"><span class="sep">|</span><button type="button" data-click="loadLogs">${tText('log.reload')}</button><button type="button" data-click="toggleAuto" id="btn-auto" aria-pressed="false">${tText('log.auto')}</button><span id="status" role="status">\u2013</span></div>`;
  const markup = html`<!DOCTYPE html><html lang="${LANG}"${design ? html` data-theme="${design}"` : ''}${dark ? html` data-dark=""` : ''}>${head}<body data-base="${base}" data-i18n="${texts}"><header><h1>${tText('log.title')}</h1>${toolbar}</header><main id="log-wrap" tabindex="0" aria-label="${tText('log.title')}"></main><script src="/js/logviewer.js?v=${version}"></script></body></html>`;

  win.document.write(asHtml(markup));
  win.document.close();
}

// Saves a service's schedule. payload = {time:"HH:MM"} or {minutes:n}; confirmed at the field.
/**
 * @param {string} name
 * @param {{ time?: string, minutes?: number }} payload
 * @param {Element} [field]
 */
async function saveJobSchedule(name, payload, field) {
  const d = await api('POST', '/v2/admin/job-schedule', { name, ...payload });
  if (d?.success) reportAtField(field);
  else showError(d);
}

// The schedules are configured in the settings only; observing and configuring in one place meant three
// save paths. A text field in 24 h form, because <input type="time"> shows "03:00 AM".
/** @param {Record<string, import('../../../frontend-types/contract').JobSchedule> | null | undefined} schedules @param {string} k */
const schedInput = (schedules, k) => {
  const sc = schedules?.[k];
  if (!sc) return html`<span class="mon-quiet">${tText('monitor.sched.none')}</span>`;
  if (sc.type === 'daily') {
    return html`<label class="mon-plan">${tText('monitor.sched.daily')} <input type="text" inputmode="numeric" maxlength="5" id="job-time-${k}" placeholder="HH:MM" class="job-sched-input mon-time" value="${sc.time}" aria-label="${tText('monitor.sched.daily_hint')}" data-change="saveJobTime" data-arg="${k}"></label>`;
  }
  if (sc.type === 'interval') {
    return html`<label class="mon-plan">${tText('monitor.sched.all')} <input inputmode="numeric" type="number" min="5" class="job-sched-input mon-minutes" aria-label="${tText('monitor.sched.interval_hint')}" value="${sc.minutes}" data-change="saveJobMinutes" data-arg="${k}"> ${tText('monitor.sched.min')}</label>`;
  }
  return '';
};
/** @param {Record<string, import('../../../frontend-types/contract').JobSchedule> | null | undefined} schedules @param {string} k */
const schedText = (schedules, k) => {
  const sc = schedules?.[k];
  if (!sc) return html`<span class="mon-quiet">${tText('monitor.sched.none')}</span>`;
  const when =
    sc.type === 'daily'
      ? `${tText('monitor.sched.daily')} ${sc.time}`
      : sc.type === 'interval'
        ? `${tText('monitor.sched.all')} ${sc.minutes} ${tText('monitor.sched.min')}`
        : '';
  return html`<span class="mon-plan">${when}</span> <a class="close-view" href="#/verwaltung/hintergrund">${tText('monitor.sched.change')}</a>`;
};

/** The schedules as fields in settings › background jobs. */
export async function loadSchedules() {
  const el = byId('settings-schedules');
  if (!el) return;
  const d = await apiData('GET', '/v2/admin/jobs');
  if (!d?.success || !d.jobs) return;
  const rows = Object.entries(d.jobs).filter(([k]) => d.schedules?.[k]);
  setHtml(
    el,
    html`<div class="tw"><table class="dt mon-table" aria-label="${tText('settings.schedules')}">
      <thead><tr><th>${tText('monitor.col.service')}</th><th>${tText('monitor.col.schedule')}</th></tr></thead>
      <tbody>${rows.map(([k]) => html`<tr><td>${serviceName(k)}</td><td>${schedInput(d.schedules, k)}</td></tr>`)}</tbody>
    </table></div>`,
  );
}
/** Line icons from the sprite as everywhere else; colored pictures looked like emojis next to them. */
const JOB_SYMBOL = /** @type {Record<string, string>} */ ({
  csvImport: 'import',
  blIds: 'link',
  boIds: 'link',
  instrQueue: 'file',
  brickset: 'refresh',
  priceJob: 'finances',
  imgDl: 'image',
  pdfJobs: 'printer',
});
const jobIconSvg = (/** @type {string} */ k) =>
  html`<svg class="ico mon-icon" aria-hidden="true"><use href="#i-${JOB_SYMBOL[k] || 'clock'}"/></svg>`;
const jobState = (/** @type {string} */ s) =>
  ({ running: tText('monitor.state.running'), done: tText('monitor.state.done'), error: tText('monitor.state.error') })[
    s
  ] || tText('monitor.state.idle');
const statusIcon = (/** @type {string} */ s, /** @type {JobStatus} */ j) => {
  if (s === 'running') return ico('clock');
  if (s === 'done') return ico('ok');
  if (s === 'error') return ico('error');
  // idle: show warning if there's pending work (total > progress or sub mentions pending)
  if (s === 'idle' && j.total > 0 && j.progress < j.total) return ico('warning');
  return ico('pause');
};
/** Only with running work: a standing bar read like a hanging run. */
const bar = (/** @type {number} */ v, /** @type {number} */ total) => {
  if (!total) return '';
  const pct = Math.min(100, Math.round((v / total) * 100));
  return html`<div class="mon-bar"><div data-width="${pct}"></div></div>`;
};
const actions = (/** @type {string} */ k, /** @type {JobStatus} */ j) =>
  [
    k === 'priceJob'
      ? html`<button class="btn btn-secondary btn-sm" type="button" data-click="clickJobTrigger">${tText('monitor.run_now')}</button>`
      : '',
    k === 'instrQueue'
      ? html`<button class="btn btn-secondary btn-sm" type="button" data-click="reimportMissingInstructions" data-self="1">${tText('monitor.import_missing')}</button>`
      : '',
    k === 'csvImport'
      ? html`<button class="btn btn-secondary btn-sm" type="button" data-click="triggerCsvSync" data-self="1">${tText('monitor.sync_now')}</button>`
      : '',
    k === 'imgDl' && j.can_redownload
      ? html`<button class="btn btn-secondary btn-sm" type="button" data-click="redownloadMissingImages" data-self="1">${tText('monitor.redownload_missing')}</button>`
      : '',
    k === 'imgDl'
      ? html`<button class="btn btn-secondary btn-sm" type="button" data-click="queueCatalogImages" data-self="1">${tText('monitor.catalog_images')}</button>`
      : '',
    k === 'bricksetRetry' && j.total > 0
      ? html`<button class="btn btn-secondary btn-sm" type="button" data-click="toggleBricksetQueue" data-self="1"><span>${tText('monitor.show')}</span></button>`
      : '',
  ].filter(Boolean);
const serviceName = (/** @type {string} */ k) =>
  tText('monitor.job.' + k) !== 'monitor.job.' + k ? tText('monitor.job.' + k) : k;

/** Fixed keys instead of composed ones; the text as in the log (src/http/proxyHint.ts). */
const PROXY_HINT = {
  gateway: 'monitor.proxy.gateway',
  docker_network: 'monitor.proxy.docker_network',
  single_address: 'monitor.proxy.one_address',
};

/** @param {string} k @param {JobStatus} j @param {Record<string, import('../../../frontend-types/contract').JobSchedule> | null | undefined} schedules */
function serviceRow(k, j, schedules) {
  const sub = textFromParts(j.sub_parts);
  return html`<tr>
          <td><span class="mon-name">${jobIconSvg(k === 'bricksetRetry' ? 'brickset' : k)}${serviceName(k)}</span></td>
          <td><span class="mon-state mon-${j.status || 'idle'}">${statusIcon(j.status, j)} ${jobState(j.status)}</span>
            ${sub ? html`<div class="mon-quiet">${sub}</div>` : ''}${j.status === 'running' && j.total > 0 ? bar(j.progress, j.total) : ''}</td>
          <td>${schedText(schedules, k)}</td>
          <td>${j.last_run ? fmtDate(/** @type {string} */ (j.last_run), 'when') : ''}</td>
          <td><div class="mon-buttons">${actions(k, j).length ? actions(k, j) : html`<span class="mon-quiet">–</span>`}</div></td>
        </tr>`;
}

/** @param {import('../../../frontend-types/contract').JobsDatabase} dbStats */
function showDbStats(dbStats) {
  const number = (/** @type {number | null | undefined} */ n) => (n || 0).toLocaleString(locale());
  const set = (/** @type {string} */ id, /** @type {string} */ v) => {
    const e = byId(id);
    if (e) e.textContent = v;
  };
  set('mon-db-sync', dbStats.csv_cache.last_sync ? fmtDate(dbStats.csv_cache.last_sync) : '–');
  set('mon-db-parts', number(dbStats.csv_cache.parts));
  set('mon-db-inventory', number(dbStats.csv_cache.inventory_parts));
  set('mon-db-bl', `${number(dbStats.bl_mapping.mapped)} / ${number(dbStats.bl_mapping.total)}`);
}

/** An open Brickset panel stays open across the refresh: its nodes move over, they are not parsed again.
 * @param {HTMLElement} el @param {ChildNode[]} kept */
function restorePanel(el, kept) {
  const newValue = byId('brickset-queue-panel');
  if (!newValue) return;
  newValue.replaceChildren(...kept);
  newValue.hidden = false;
  const button = el.querySelector('[data-click="toggleBricksetQueue"] span');
  if (button) button.textContent = tText('monitor.collapse');
}

export async function loadMonitor() {
  const el = byId('monitor-content');
  if (!el) return;
  stopMonitor();
  const run = ++monitorState.monitorRun;
  // Calm every 15 s, every 10 s while something is running; a failed fetch still schedules the next round.
  // A round is two requests from the account's budget; every 5 s an open monitor during a long job used it up fast.
  const round = async () => {
    const active = await render();
    if (run !== monitorState.monitorRun) return;
    monitorState.monitorTimer = setTimeout(
      () => ifVisible(() => run === monitorState.monitorRun && round()),
      active ? 10_000 : 15_000,
    );
  };
  const render = async () => {
    const d = await apiData('GET', '/v2/admin/jobs');
    if (!d?.success) return false;
    const { jobs, schedules } = d;
    const panel = byId('brickset-queue-panel');
    const kept = panel && !panel.hidden ? [...panel.childNodes] : null;
    showDbStats(d.db);

    setHtml(
      el,
      html`
      <p class="mon-hint">${tText('monitor.services_hint')}</p>
      ${d.degraded?.length ? html`<p class="mon-hint" role="status">${tText('monitor.degraded', { parts: d.degraded.join(', ') })}</p>` : ''}
      ${d.proxy_hint ? html`<p class="mon-warning" role="status" id="mon-proxy-hint">${ico('warning')} ${tText(PROXY_HINT[d.proxy_hint.kind], d.proxy_hint.vars)}</p>` : ''}
      <div class="tw"><table class="dt mon-table mon-services" aria-label="${tText('table.services')}">
        <thead><tr><th>${tText('monitor.col.service')}</th><th>${tText('monitor.col.state')}</th><th>${tText('monitor.col.schedule')}</th><th>${tText('monitor.col.last')}</th><th>${tText('monitor.col.actions')}</th></tr></thead>
        <tbody>${Object.entries(jobs).map(([k, j]) => serviceRow(k, j, schedules))}</tbody>
      </table></div>
      ${jobs.bricksetRetry ? html`<div id="brickset-queue-panel" class="mon-panel" hidden></div>` : ''}`,
    );

    if (kept !== null) restorePanel(el, kept);

    await showJobs();
    return Object.values(jobs).some(j => j.status === 'running');
  };
  await round();
}

/** When leaving the tab: stop polling. @returns {boolean} whether it was running */
export function stopMonitor() {
  monitorState.monitorRun++;
  if (!monitorState.monitorTimer) return false;
  clearTimeout(monitorState.monitorTimer);
  monitorState.monitorTimer = null;
  return true;
}

// ── Register handlers with the dispatcher (js/core/registry.js); it belongs to the module that implements it. ──
function clickJobTrigger() {
  document.getElementById('btn-job-trigger')?.click();
}

/**
 * @param {string} k
 * @this {HTMLInputElement}
 */
function saveJobTime(k) {
  const m = /^\s*(\d{1,2})\s*[:.]?\s*(\d{2})\s*$/.exec(this.value);
  const valid = !!m && +m[1] < 24 && +m[2] < 60;
  fieldError(this.id, valid ? '' : tText('monitor.sched.invalid'));
  if (!valid) return;
  this.value = m[1].padStart(2, '0') + ':' + m[2];
  saveJobSchedule(k, { time: this.value }, this);
}

/**
 * @param {string} k
 * @this {HTMLInputElement}
 */
function saveJobMinutes(k) {
  saveJobSchedule(k, { minutes: Number(this.value) }, this);
}

registerActions({ openLogViewer, clickJobTrigger, saveJobTime, saveJobMinutes });
