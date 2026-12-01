// Both sides of the monitoring together: the list of services and the log window.
import { registerActions } from './registry.js';
import { asHtml, escHtmlAttr, esc, html, rawHtml } from './escaping.js';
import { api, apiData } from './api.js';
import { ico, G, setHtml, ifVisible } from './dom.js';
import { fmtDate } from './format.js';
import { reportAtField, toast, showError } from './messages.js';
import { LANG, locale, t, tRaw } from '../i18n.js';
import { showJobs } from './job-list.js';
import { viewState } from './view-state.js';
const monitorState = viewState(() => ({
  /** @typedef {import('../../frontend-types/contract').JobPause} QueuePause */
  /** @typedef {import('../../frontend-types/contract').Job} QueueJob */
  /** @typedef {import('../../frontend-types/contract').JobStatus} JobStatus */
  /** Timer of the job list while the tab is open. @type {ReturnType<typeof setTimeout> | null} */
  monitorTimer: null,
  /** Counts the runs: a response after stopping schedules no new round. */
  monitorRun: 0,
}));

// What logviewer.js writes at runtime, e.g. the changing label of the auto button.
const WINDOW_TEXTS = ['common.loading', 'common.network_error', 'log.none_found', 'log.entries', 'toast.error'].concat(
  ['log.auto', 'log.stop', 'log.level.info', 'log.level.warn', 'log.level.error', 'log.more_rows'],
  ['log.more_rows_one'],
);

/** @param {'info' | 'warn' | 'error'} level @param {string} char @param {boolean} on */
function levelsButton(level, char, on) {
  return (
    `<button type="button" class="lvbtn ${level}-btn${on ? ' active' : ''}" id="btn-${level}" data-click="toggleLevel"` +
    ` data-arg="${level}" aria-pressed="${on}"><span aria-hidden="true">${char}</span> ` +
    `${esc(tRaw(`log.level.${level}`))}</button>`
  );
}

function openLogViewer() {
  const win = window.open('', '_blank', 'width=1200,height=750,resizable=yes,scrollbars=yes');
  if (!win) {
    toast(tRaw('popup.blocked'), 'error');
    return;
  }
  const base = window.location.origin;

  // The time spans as data: the label stands there once, in the user's language.
  const spans = [15, 30, 60, 360, 1440, 2880]
    .map(min => {
      const text =
        min < 60 ? t('log.minutes_n', { n: min }) : min === 60 ? t('log.hour_1') : t('log.hours_n', { n: min / 60 });
      return '<option value="' + min + '">' + text + '</option>';
    })
    .join('');

  // The window follows the app's theme and light/dark; werkbank is dark without a variant.
  const root = document.documentElement;
  const design = root.getAttribute('data-theme') || '';
  const dark = root.hasAttribute('data-dark') || design === 'werkbank';
  const markup =
    '<!DOCTYPE html><html lang="' +
    escHtmlAttr(LANG) +
    '"' +
    (design ? ' data-theme="' + escHtmlAttr(design) + '"' : '') +
    (dark ? ' data-dark=""' : '') +
    '><head>' +
    '<meta charset="UTF-8"><title>' +
    esc(tRaw('log.title')) +
    '</title>' +
    '<link rel="stylesheet" href="/tokens.css?v=' +
    (window.__APP_VERSION || Date.now()) +
    '">' +
    '<link rel="stylesheet" href="/logviewer.css?v=' +
    (window.__APP_VERSION || Date.now()) +
    '">' +
    '</head><body' +
    ' data-base="' +
    escHtmlAttr(base) +
    '"' +
    ' data-i18n="' +
    escHtmlAttr(JSON.stringify(Object.fromEntries(WINDOW_TEXTS.map(k => [k, tRaw(k)])))) +
    '">' +
    '<header>' +
    '<h1>' +
    esc(tRaw('log.title')) +
    '</h1>' +
    '<div class="toolbar">' +
    '<label class="vh" for="period">' +
    esc(tRaw('log.period')) +
    '</label>' +
    '<select id="period" data-change="loadLogs">' +
    spans +
    '</select>' +
    '<span class="sep">|</span>' +
    levelsButton('info', '\u2139', false) +
    levelsButton('warn', '\u26A0', true) +
    levelsButton('error', '\u2716', true) +
    '<span class="sep">|</span>' +
    '<input id="search" type="search" aria-label="' +
    escHtmlAttr(tRaw('log.search')) +
    '" placeholder="' +
    escHtmlAttr(tRaw('log.search')) +
    '" data-input="renderLogs">' +
    '<span class="sep">|</span>' +
    '<button type="button" data-click="loadLogs">' +
    esc(tRaw('log.reload')) +
    '</button>' +
    '<button type="button" data-click="toggleAuto" id="btn-auto" aria-pressed="false">' +
    esc(tRaw('log.auto')) +
    '</button>' +
    '<span id="status" role="status">\u2013</span>' +
    '</div>' +
    '</header>' +
    '<main id="log-wrap" tabindex="0" aria-label="' +
    escHtmlAttr(tRaw('log.title')) +
    '"></main>' +
    '<script src="/js/logviewer.js?v=' +
    (window.__APP_VERSION || Date.now()) +
    '"></script>' +
    '</body></html>';

  win.document.write(asHtml(rawHtml(markup)));
  win.document.close();
}

/** One spelled-out key per server code: that way test/i18n-calls.test.js checks that it exists. */
/** @type {Record<string, (w?: Record<string, string | number>) => string>} */
const SUB_TEXTS = {
  part_mapped: w => tRaw('monitor.sub.part_mapped', w),
  // At 0 the plural form said "all 0 …".
  all_mapped: w => tRaw(Number(w?.n) === 0 ? 'monitor.sub.nichts_to_assign' : 'monitor.sub.all_mapped', w),
  pending: w => tRaw('monitor.sub.pending', w),
  all_done: w => tRaw('monitor.sub.all_done', w),
  none_pending: w => tRaw('monitor.sub.none_pending', w),
  retry_ready: w => tRaw('monitor.sub.retry_ready', w),
  wait_tomorrow: w => tRaw('monitor.sub.wait_morgen', w),
  images_loading: w => tRaw('monitor.sub.images_load', w),
  images_open: w => tRaw('monitor.sub.images_open', w),
  imgs_cached: w => tRaw(Number(w?.n) === 0 ? 'monitor.sub.none_images' : 'monitor.sub.imgs_cached', w),
  catalog_queue: w => tRaw('monitor.sub.catalog_warteschlange', w),
  never_ran: w => tRaw('monitor.sub.job_nie', w),
  no_run: w => tRaw('monitor.sub.no_run', w),
  new_search: w => tRaw('monitor.sub.new_search', w),
  reloaded: w => tRaw('monitor.sub.new_loaded', w),
  pdf_running: w => tRaw('monitor.sub.pdf_running', w),
  pdf_ready: w => tRaw('monitor.sub.pdf_ready', w),
  no_active: w => tRaw('monitor.sub.no_active', w),
  holding: w => tRaw('monitor.sub.stock', w),
};

/**
 * Subtitle from the server's codes (src/management/service.ts); the sentences are only in the language files.
 * An unknown code (newer server) falls back to the server's text.
 * @param {{ code: string, values?: Record<string, string | number>, ago?: string }[]} parts @param {string} sub
 */
function subFromCodes(parts, sub) {
  const text = (/** @type {string} */ code, /** @type {Record<string, string | number> | undefined} */ values) => {
    const f = Object.hasOwn(SUB_TEXTS, code) ? SUB_TEXTS[code] : null;
    return f ? f(values) : null;
  };
  const pieces = parts.map(t => {
    const s = text(t.code, t.values);
    return s === null ? null : (t.ago ? (text(t.ago, undefined) ?? '') + ' ' : '') + s;
  });
  return pieces.includes(null) ? translateJobSub(sub) : pieces.join(' · ');
}

/** The server's job subtitle in the user's language: the jobs do not know it. @param {string} sub */
function translateJobSub(sub) {
  if (!sub) return '';
  let m;
  m = sub.match(/^Alle (\d+) gemappt$/);
  if (m) return SUB_TEXTS.all_mapped({ n: Number(m[1]) });
  if (sub === 'Alle erledigt') return tRaw('monitor.sub.all_done');
  m = sub.match(/^Alle (\d+) Bilder gecacht$/);
  if (m) return SUB_TEXTS.imgs_cached({ n: Number(m[1]) });
  if (sub === 'Alle Bilder gecacht') return tRaw('monitor.sub.imgs_cached', { n: '' }).trim();
  if (/^Keine aktiven/.test(sub)) return tRaw('monitor.sub.no_active');
  m = sub.match(/^(\d+) Sets bereit zum Retry, (\d+) warten$/);
  if (m) return tRaw('monitor.sub.retry_ready', { n: m[1], w: m[2] });
  m = sub.match(/^(\d+) aktualisiert, (\d+) Fehler — ([\d.]+)s$/);
  if (m) return tRaw('monitor.sub.updated_errors', { upd: m[1], err: m[2], sec: m[3] });
  if (sub === 'Starte\u2026' || sub === 'Starte...') return tRaw('monitor.starting');
  return sub; // unknown: unchanged
}

// Saves a service's schedule. payload = {time:"HH:MM"} or {minutes:n}; confirmed at the field.
/**
 * @param {string} name
 * @param {{ time?: string, minutes?: number }} payload
 * @param {Element} [field]
 */
export async function saveJobSchedule(name, payload, field) {
  const d = await api('POST', '/v2/admin/job-schedule', { name, ...payload });
  if (d?.success) reportAtField(field);
  else showError(d);
}

// The schedules are in the settings (field); here, under "background jobs", only as text with a
// link there: observing and configuring in one place were three save paths side by side.
// The time as a text field in 24 h form: <input type="time"> shows the browser's form ("03:00 AM").
/** @param {Record<string, import('../../frontend-types/contract').JobSchedule> | null | undefined} schedules @param {string} k */
const schedInput = (schedules, k) => {
  const sc = schedules?.[k];
  if (!sc) return html`<span class="mon-quiet">${tRaw('monitor.sched.none')}</span>`;
  if (sc.type === 'daily') {
    return html`<label class="mon-plan">${tRaw('monitor.sched.daily')} <input type="text" inputmode="numeric" maxlength="5" placeholder="HH:MM" class="job-sched-input mon-time" value="${sc.time}" aria-label="${tRaw('monitor.sched.daily_hint')}" data-change="saveJobTime" data-arg="${k}"></label>`;
  }
  if (sc.type === 'interval') {
    return html`<label class="mon-plan">${tRaw('monitor.sched.all')} <input inputmode="numeric" type="number" min="5" class="job-sched-input mon-minutes" aria-label="${tRaw('monitor.sched.interval_hint')}" value="${sc.minutes}" data-change="saveJobMinutes" data-arg="${k}"> ${tRaw('monitor.sched.min')}</label>`;
  }
  return '';
};
/** @param {Record<string, import('../../frontend-types/contract').JobSchedule> | null | undefined} schedules @param {string} k */
const schedText = (schedules, k) => {
  const sc = schedules?.[k];
  if (!sc) return html`<span class="mon-quiet">${tRaw('monitor.sched.none')}</span>`;
  const when =
    sc.type === 'daily'
      ? `${tRaw('monitor.sched.daily')} ${sc.time}`
      : sc.type === 'interval'
        ? `${tRaw('monitor.sched.all')} ${sc.minutes} ${tRaw('monitor.sched.min')}`
        : '';
  return html`<span class="mon-plan">${when}</span> <a class="close-view" href="#/einstellungen/hintergrund">${tRaw('monitor.sched.change')}</a>`;
};

/** The schedules as fields in settings › background jobs. */
export async function loadSchedules() {
  const el = G('settings-schedules');
  if (!el) return;
  const d = await apiData('GET', '/v2/admin/jobs');
  if (!d?.success || !d.jobs) return;
  const rows = Object.entries(d.jobs).filter(([k]) => d.schedules?.[k]);
  setHtml(
    el,
    html`<div class="tw"><table class="dt mon-table" aria-label="${tRaw('settings.schedules')}">
      <thead><tr><th>${tRaw('monitor.col.service')}</th><th>${tRaw('monitor.col.schedule')}</th></tr></thead>
      <tbody>${rows.map(([k, j]) => html`<tr><td>${serviceName(k, j)}</td><td>${schedInput(d.schedules, k)}</td></tr>`)}</tbody>
    </table></div>`,
  );
}
/** Line icons from the sprite as everywhere else; colored pictures looked like emojis next to them. */
const JOB_SYMBOL = /** @type {Record<string, string>} */ ({
  csvImport: 'import',
  blIds: 'link',
  instrQueue: 'file',
  brickset: 'refresh',
  priceJob: 'finances',
  imgDl: 'image',
  pdfJobs: 'printer',
});
const jobIconSvg = (/** @type {string} */ k) =>
  html`<svg class="ico mon-icon" aria-hidden="true"><use href="#i-${JOB_SYMBOL[k] || 'clock'}"/></svg>`;
const jobState = (/** @type {string} */ s) =>
  ({ running: tRaw('monitor.state.running'), done: tRaw('monitor.state.done'), error: tRaw('monitor.state.error') })[
    s
  ] || tRaw('monitor.state.idle');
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
      ? html`<button class="btn bs btn-sm" type="button" data-click="clickJobTrigger">${tRaw('monitor.run_now')}</button>`
      : '',
    k === 'instrQueue'
      ? html`<button class="btn bs btn-sm" type="button" data-click="reimportMissingInstructions" data-self="1">${tRaw('monitor.import_missing')}</button>`
      : '',
    k === 'csvImport'
      ? html`<button class="btn bs btn-sm" type="button" data-click="triggerCsvSync" data-self="1">${tRaw('monitor.sync_now')}</button>`
      : '',
    k === 'imgDl' && j.canRedownload
      ? html`<button class="btn bs btn-sm" type="button" data-click="redownloadMissingImages" data-self="1">${tRaw('monitor.redownload_missing')}</button>`
      : '',
    k === 'imgDl'
      ? html`<button class="btn bs btn-sm" type="button" data-click="queueCatalogImages" data-self="1">${tRaw('monitor.catalog_images')}</button>`
      : '',
    k === 'bricksetRetry' && j.total > 0
      ? html`<button class="btn bs btn-sm" type="button" data-click="toggleBricksetQueue" data-self="1"><span>${tRaw('monitor.show')}</span></button>`
      : '',
  ].filter(Boolean);
const serviceName = (/** @type {string} */ k, /** @type {JobStatus} */ j) =>
  tRaw('monitor.job.' + k) !== 'monitor.job.' + k ? tRaw('monitor.job.' + k) : j.label || k;

/** Fixed keys instead of composed ones (test/i18n-calls.test.js); text as in the log (src/http/proxyHint.ts). */
const PROXY_HINT = {
  gateway: 'monitor.proxy.gateway',
  docker_network: 'monitor.proxy.docker_network',
  single_address: 'monitor.proxy.one_address',
};

/** @param {string} k @param {JobStatus} j @param {Record<string, import('../../frontend-types/contract').JobSchedule> | null | undefined} schedules */
function serviceRow(k, j, schedules) {
  const sub = j.sub_parts?.length ? subFromCodes(j.sub_parts, j.sub ?? '') : translateJobSub(j.sub ?? '');
  return html`<tr>
          <td><span class="mon-name">${jobIconSvg(k === 'bricksetRetry' ? 'brickset' : k)}${serviceName(k, j)}</span></td>
          <td><span class="mon-state mon-${j.status || 'idle'}">${statusIcon(j.status, j)} ${jobState(j.status)}</span>
            ${j.sub_parts?.length || j.sub ? html`<div class="mon-quiet">${sub}</div>` : ''}${j.status === 'running' && j.total > 0 ? bar(j.progress, j.total) : ''}</td>
          <td>${schedText(schedules, k)}</td>
          <td>${j.lastRun ? fmtDate(/** @type {string} */ (j.lastRun), 'when') : ''}</td>
          <td><div class="mon-buttons">${actions(k, j).length ? actions(k, j) : html`<span class="mon-quiet">–</span>`}</div></td>
        </tr>`;
}

/** @param {{ csvCache: { lastSync?: string, parts?: number, inventoryParts?: number }, blMapping: { mapped?: number, total?: number } }} dbStats */
function showDbStats(dbStats) {
  const number = (/** @type {number | null | undefined} */ n) => (n || 0).toLocaleString(locale());
  const set = (/** @type {string} */ id, /** @type {string} */ v) => {
    const e = G(id);
    if (e) e.textContent = v;
  };
  set('mon-db-sync', dbStats.csvCache.lastSync ? fmtDate(dbStats.csvCache.lastSync) : '–');
  set('mon-db-parts', number(dbStats.csvCache.parts));
  set('mon-db-inventory', number(dbStats.csvCache.inventoryParts));
  set('mon-db-bl', `${number(dbStats.blMapping.mapped)} / ${number(dbStats.blMapping.total)}`);
}

/** An open Brickset panel stays open across the refresh. @param {HTMLElement} el @param {string} panelHTML */
function restorePanel(el, panelHTML) {
  const newValue = G('brickset-queue-panel');
  if (!newValue) return;
  setHtml(newValue, rawHtml(panelHTML));
  newValue.style.display = 'block';
  const button = el.querySelector('[data-click="toggleBricksetQueue"] span');
  if (button) button.textContent = tRaw('monitor.collapse');
}

export async function loadMonitor() {
  const el = G('monitor-content');
  if (!el) return;
  stopMonitor();
  const run = ++monitorState.monitorRun;
  // Calm every 15 s, every 5 s while something is running; a failed fetch still schedules the next round.
  const round = async () => {
    const active = await render();
    if (run !== monitorState.monitorRun) return;
    monitorState.monitorTimer = setTimeout(
      () => ifVisible(() => run === monitorState.monitorRun && round()),
      active ? 5000 : 15000,
    );
  };
  const render = async () => {
    const d = await apiData('GET', '/v2/admin/jobs');
    if (!d?.success) return false;
    const { jobs, schedules } = d;
    // The contract does not name db and lastRun (JobsResponse); the server sends them along.
    const dbStats =
      /** @type {{ csvCache: { lastSync?: string, parts?: number, inventoryParts?: number }, blMapping: { mapped?: number, total?: number } }} */ (
        d.db
      );
    const panel = G('brickset-queue-panel');
    const panelHTML = panel && panel.style.display !== 'none' ? panel.innerHTML : null;
    showDbStats(dbStats);

    setHtml(
      el,
      html`
      <p class="mon-hint">${tRaw('monitor.services_hint')}</p>
      ${d.degraded?.length ? html`<p class="mon-hint" role="status">${tRaw('monitor.degraded', { parts: d.degraded.join(', ') })}</p>` : ''}
      ${d.proxy_hint ? html`<p class="mon-warning" role="status" id="mon-proxy-hint">${ico('warning')} ${tRaw(PROXY_HINT[d.proxy_hint.kind], d.proxy_hint.vars)}</p>` : ''}
      <div class="tw"><table class="dt mon-table mon-services" aria-label="${tRaw('table.services')}">
        <thead><tr><th>${tRaw('monitor.col.service')}</th><th>${tRaw('monitor.col.state')}</th><th>${tRaw('monitor.col.schedule')}</th><th>${tRaw('monitor.col.last')}</th><th>${tRaw('monitor.col.actions')}</th></tr></thead>
        <tbody>${Object.entries(jobs).map(([k, j]) => serviceRow(k, j, schedules))}</tbody>
      </table></div>
      ${jobs.bricksetRetry ? html`<div id="brickset-queue-panel" class="mon-panel" data-style="display:none"></div>` : ''}`,
    );

    if (panelHTML !== null) restorePanel(el, panelHTML);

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

// ── Register handlers with the dispatcher (js/registry.js); it belongs to the module that implements it. ──
registerActions({ openLogViewer });
