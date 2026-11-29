// The v1 section of the monitoring page: what still calls the old API before it is removed.
import { html } from './escaping.js';
import { fmtDate } from './format.js';
import { tRaw } from '../i18n.js';

/** Fixed keys instead of composed ones; `app:<n>` carries the API level the app sends (X-App-Api). */
const V1_CLIENT = {
  app: 'monitor.v1.client.app',
  browser: 'monitor.v1.client.browser',
  script: 'monitor.v1.client.script',
  other: 'monitor.v1.client.other',
  unknown: 'monitor.v1.client.unknown',
};
const v1Client = (/** @type {string} */ c) =>
  c.startsWith('app:')
    ? tRaw('monitor.v1.client.app_api', { api: c.slice(4) })
    : tRaw(V1_CLIENT[/** @type {keyof typeof V1_CLIENT} */ (c)] ?? 'monitor.v1.client.other');

/** What still calls /api/v1, so the admin can tell when removing it strands nobody.
 * @param {import('../../frontend-types/contract').JobsResponse['v1_calls']} v */
export function v1Section(v) {
  if (!v) return '';
  const title = html`<h3 class="mon-subtitle">${tRaw('monitor.v1.title', { days: v.days })}</h3>`;
  const hint = html`<p class="mon-hint">${tRaw(v.total ? 'monitor.v1.hint' : 'monitor.v1.none', { date: fmtDate(v.sunset) })}</p>`;
  if (!v.total) return html`<section id="mon-v1">${title}${hint}</section>`;
  return html`<section id="mon-v1">${title}${hint}
      <div class="tw"><table class="dt mon-table" aria-label="${tRaw('table.v1_calls')}">
        <thead><tr><th>${tRaw('monitor.v1.col.route')}</th><th>${tRaw('monitor.v1.col.client')}</th><th>${tRaw('monitor.v1.col.calls')}</th><th>${tRaw('monitor.v1.col.last')}</th></tr></thead>
        <tbody>${v.rows.map(r => html`<tr><td><code>${r.route}</code></td><td>${v1Client(r.client)}</td><td>${r.calls}</td><td>${fmtDate(r.last_day)}</td></tr>`)}</tbody>
      </table></div></section>`;
}
