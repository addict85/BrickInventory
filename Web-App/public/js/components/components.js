// Building blocks for views, so what should look the same is built in one place.
import { api } from '../generic/api.js';
import { ico, G, setHtml } from '../generic/dom.js';
import { counted, fmtBig, fmtPct, isGift, todayIso } from '../generic/format.js';
import { toast, showError } from '../generic/messages.js';
import { confirmDelete } from '../generic/confirm-prompt.js';
import { echoDate } from '../generic/form.js';
import { tRaw } from '../../i18n.js';
import { registerActions, resolveAction } from '../core/registry.js';
import { html, joinHtml } from '../core/escaping.js';
import { loggedInAccount, accountCurrency } from '../core/state.js';
import { viewState } from '../core/view-state.js';

/**
 * A row "label — value" in a detail view. Both sides follow html``: text is escaped, markup from html``
 * or t() (fields, color dots, buttons) passes through.
 * @param {string | import('../core/escaping.js').SafeHtml} label
 * @param {import('../core/escaping.js').Markup | string} value
 * @param {object} [o]
 * @param {string} [o.valueClass]  additional class on the value element (layout of several parts)
 * @param {string} [o.valueId]    id on the value element, for filling it later
 * @param {string} [o.class]    additional class on the row
 * @param {boolean} [o.pair]     as dt/dd, for rows in a <dl>: screen readers announce name and value as a pair
 */
export function detailRow(label, value, o = {}) {
  const zClass = o.class ? ` ${o.class}` : '';
  const c = o.valueClass ? ` ${o.valueClass}` : '';
  const i = o.valueId ? html` id="${o.valueId}"` : '';
  const pair = o.pair
    ? html`<dt class="dl">${label}</dt><dd class="dv${c}"${i}>${value}</dd>`
    : html`<span class="dl">${label}</span><span class="dv${c}"${i}>${value}</span>`;
  return html`<div class="dr${zClass}">${pair}</div>`;
}

/**
 * The loading indicator — spinner and text, as five places built it.
 *
 * @param {string} text already translated text
 * @param {{ class?: string, small?: boolean }} [o]  small: an area, e.g. for the chart; class: e.g. extra padding
 */
export function loadDisplay(text, o = {}) {
  // Without text only the spinner, where the text next to it already says what is awaited.
  const content = o.small
    ? html`<div class="skeleton-surface"></div>`
    : html`<div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row short"></div>`;
  return html`${html`<div class="load-skeleton${o.small ? ' small' : ''}${o.class ? ` ${o.class}` : ''}" role="status" aria-busy="true">`}${html`<span class="vh">${text || tRaw('common.loading')}</span>${content}</div>`}`;
}

/**
 * Placeholder tiles in the shape of the content while it loads: the page does not jump afterwards, and one sees
 * what is coming. The text is for screen readers.
 * @param {number} count
 * @param {string} text already translated
 * @param {'set'|'part'} [kind]
 */
export function skeletonTiles(count, text, kind = 'set') {
  const grid = kind === 'part' ? 'parts-grid' : 'sgrid';
  const tile = html`<div class="${kind === 'part' ? 'part-card' : 'sc'} skeleton" aria-hidden="true"><div class="skeleton-image"></div><div class="skeleton-row"></div><div class="skeleton-row short"></div></div>`;
  return html`<div class="${grid} skeleton-grid" role="status" aria-busy="true"><span class="vh">${text}</span>${Array.from({ length: count }, () => tile)}</div>`;
}

/**
 * Placeholder rows for lists and detail views (wishlist, set detail), like skeletonTiles for grids.
 * @param {number} count
 * @param {string} text already translated
 */
export function skeletonRows(count, text) {
  const row = html`<div class="skeleton-list-row" aria-hidden="true"><div class="skeleton-image"></div><div><div class="skeleton-row"></div><div class="skeleton-row short"></div></div></div>`;
  return html`<div class="skeleton-list" role="status" aria-busy="true"><span class="vh">${text}</span>${Array.from({ length: count }, () => row)}</div>`;
}

/**
 * One dash for a missing value instead of `x || '—'` and `x ?? '–'`.
 * @param {unknown} value
 */
export function orStroke(value) {
  return value === null || value === undefined || value === '' ? '—' : String(value);
}

/**
 * Error state of a list: reason and "try again". An empty list at this place would read as
 * "nothing captured", although only the server did not answer.
 * @param {{ reason?: string, again: string, arg?: string, title?: string, details?: string }} o  again: name of the load function (data-click)
 */
function errorState(o) {
  const arg = o.arg ? html` data-arg="${o.arg}"` : '';
  const details = o.details
    ? html`<details class="error-details"><summary>${tRaw('list.details')}</summary><code>${o.details}</code></details>`
    : '';
  return html`${html`<div class="empty empty-state error-state" role="alert"><div class="empty-ico">${ico('warning')}</div>`}${html`<h2>${o.title || tRaw('list.error_title')}</h2><p>${o.reason || tRaw('common.unknown_error')}</p>${details}`}${html`<button type="button" class="btn bp" data-reading data-click="${o.again}"${arg}>${ico('refresh')}<span>${tRaw('list.again')}</span></button></div>`}`;
}

/**
 * A list already shown stays (with a message), otherwise `target` shows the error state.
 * @param {HTMLElement|null} target
 * @template D
 * @param {D} d response of api(); null counts as an error
 * @param {{ again: string, arg?: string, keep?: boolean, title?: string }} o
 * @returns {d is Extract<D, { success: false }>} true if the caller should stop
 */
export function listLoadError(target, d, o) {
  const a =
    /** @type {{ success?: unknown, status?: number, error?: unknown, networkError?: boolean, waitSec?: unknown } | null | undefined} */ (
      d
    );
  if (a && a.success !== false) return false;
  // The expired session is reported by the login card; "try again" would not help there.
  if (a?.status === 401) return true;
  const { reason, details } = clearerReason(a);
  const again = () => {
    const f = resolveAction(o.again);
    if (f) o.arg !== undefined ? f(o.arg) : f();
  };
  // "The last state stays" only if there is one: above an error state the toast would contradict the list.
  const alterStatus = o.keep && !target?.querySelector('.error-state, .load-skeleton, .skeleton-grid');
  const throttled = a?.status === 429;
  if (alterStatus)
    toast(
      throttled ? reason : tRaw('list.alter_status_short'),
      'error',
      { text: tRaw('list.again'), fn: again },
      throttled ? undefined : [reason, details].filter(Boolean).join(' — '),
    );
  else if (target) setHtml(target, errorState({ reason: reason, details, again: o.again, arg: o.arg, title: o.title }));
  return true;
}

/**
 * A 5xx tells a layperson nothing: show what they can do, the raw text under "details". 4xx texts come
 * readable from the server.
 * @param {{ networkError?: boolean, status?: number, error?: unknown, errorCode?: number, waitSec?: unknown } | null | undefined} d response of api()
 * @returns {{ reason: string, details?: string }}
 */
export function clearerReason(d) {
  if (d?.networkError) return { reason: tRaw('net.list_offline') };
  if (d?.status === 429)
    return { reason: tRaw('list.throttled', { minutes: Math.max(1, Math.ceil((Number(d.waitSec) || 60) / 60)) }) };
  if (!d || (d.status ?? 0) >= 500 || !d.error)
    return {
      reason: tRaw(loggedInAccount?.isAdmin ? 'list.server_error_admin' : 'list.server_error'),
      details: d?.errorCode ? tRaw('api.error_code', { status: d.errorCode }) : d?.error ? String(d.error) : undefined,
    };
  return { reason: String(d.error) };
}

/**
 * "144 from sets · 250 individually" — empty as long as only one of the two sources has something.
 * @param {number} fromSets
 * @param {number} single
 */
export function partsBreakdown(fromSets, single) {
  if (!fromSets || !single) return '';
  return tRaw('parts.stat.breakdown', { sets: fmtBig(fromSets), single: fmtBig(single) });
}

/**
 * A real button in a cell: a focusable <tr> told screen readers neither role nor target. The <span>
 * keeps the space in "Brick 2 x 4 (Black)" inside the flex button.
 * @param {{ click: string, arg?: string | number, arg2?: string | number, arg3?: string | number }} target
 * @param {import('../core/escaping.js').Markup | string} visible content of the cell
 * @param {string} name name of the button; contains the visible text
 */
export function rowsButton(target, visible, name) {
  return html`<button type="button" class="row-open" data-click="${target.click}"${target.arg !== undefined ? html` data-arg="${target.arg}"` : ''}${target.arg2 !== undefined ? html` data-arg2="${target.arg2}"` : ''}${target.arg3 !== undefined ? html` data-arg3="${target.arg3}"` : ''} aria-label="${name}"><span>${visible}</span></button>`;
}

const componentsState = viewState(() => ({
  tileNr: 0,
}));
/**
 * The tile's one control: a real button on its title, the grid's tab stop (js/core/roving-grid.js). The tile
 * keeps data-click for the pointer; `shortcut` is the key of its corner button (Delete, +).
 * @param {{ click: string, args: (string | number)[], k: ReturnType<typeof tileName>, label: unknown, prefix?: string, shortcut?: string }} o
 */
export function tileOpen(o) {
  const names = ['data-arg', 'data-arg2', 'data-arg3'];
  const args = joinHtml(o.args.map((a, i) => html` ${names[i]}="${String(a)}"`));
  const key = o.shortcut ? html` aria-keyshortcuts="${o.shortcut}"` : '';
  const prefix = o.prefix ? html`<span class="visually-hidden">${o.prefix} </span>` : '';
  return html`<button type="button" class="tile-open" tabindex="-1" data-click="${o.click}"${args}${o.k.attr}${key}>${prefix}${o.label}</button>`;
}

/** Name from number and name only, the rest as description ("label in name").
 * @param {number} [parts] describing elements; `k.part(i)` gives id and aria-hidden */
export function tileName(parts = 1) {
  const id = `tile-${++componentsState.tileNr}`;
  const ids = Array.from({ length: parts }, (_, i) => `${id}-${i + 1}`);
  return {
    attr: html` aria-describedby="${ids.join(' ')}"`,
    part: (/** @type {number} */ i) => html` id="${ids[i]}" aria-hidden="true"`,
  };
}

/** "≈" before a purchase price that is an inserted market price; otherwise it would read as paid.
 * @param {string | import('../core/escaping.js').SafeHtml} content text (escaped here) or markup from html`` */
export function estimatedPurchase(content) {
  const hint = tRaw('acq.estimated');
  return html`<span class="purchase-estimated" title="${hint}"><span role="img" aria-label="${hint}">≈</span> ${content}</span>`;
}

/**
 * P&L badge. For a purchase price of 0 "gift" instead of a percentage: computed against 0 it would say "+327,600
 * %", and that says nothing.
 * @param {number | string | null | undefined} pct
 * @param {unknown} [purchase]
 */
export function pnlBadge(pct, purchase) {
  if (isGift(purchase)) return html`<span class="pnl-gift">${tRaw('finance.gift')}</span>`;
  if (pct === null || pct === undefined) return '';
  const v = parseFloat(String(pct));
  const cls = v > 0 ? 'pnl-pos' : v < 0 ? 'pnl-neg' : 'pnl-new';
  return html`<span class="${cls}">${fmtPct(v)}</span>`;
}

/**
 * An account, named the same everywhere: the name, for the own one with "(me)". Set detail, tiles, finances and
 * wishlist otherwise called the same account "me", "ux22" and "ux22 (me)".
 * @param {{ id: number, username: string }} o
 */
export function accountDisplay(o) {
  return loggedInAccount && o.id === loggedInAccount.id ? `${o.username} ${tRaw('household.me')}` : o.username;
}

/**
 * Owner badges only if ANOTHER account is involved: in the household they prevent moving the
 * wrong copy; the own name on every tile would only be noise.
 * @param {{ owners?: { id: number, username: string }[] } | null | undefined} item
 */
export function ownerBadges(item) {
  if (!item?.owners?.length) return '';
  if (item.owners.every(o => loggedInAccount && o.id === loggedInAccount.id)) return '';
  return html`${item.owners.map(o => html`<span class="cond-badge owner-badge" title="${accountDisplay(o)}">${accountDisplay(o)}</span>`)}`;
}

/**
 * New is the rule and gets a badge only with `always` (a table column, where empty reads as unknown).
 * @param {{ conditions?: string[] | null, condition?: string | null } | null | undefined} item
 */
export function condBadges(item, always = false) {
  const list =
    Array.isArray(item?.conditions) && item.conditions.length ? item.conditions : [item?.condition === 'U' ? 'U' : 'N'];
  if (!always && list.every(c => c !== 'U'))
    return html`<span class="vh">${tRaw('common.condition')}: ${tRaw('common.condition_badge_new')}</span>`;
  return html`${list.map((/** @type {string} */ c) =>
    c === 'U'
      ? html`<span class="cond-badge cond-used"><span class="vh">${tRaw('common.condition')}: </span>${tRaw('common.condition_used')}</span>`
      : html`<span class="cond-badge cond-new"><span class="vh">${tRaw('common.condition')}: </span>${tRaw('common.condition_badge_new')}</span>`,
  )}`;
}

/** Capture dialogs of the collection: set, part, fig — built the same way (initial focus: data-first-focus). */
// Without data-arg the dispatcher passes the event as the first argument.
const kindOf = (/** @type {unknown} */ kind) => (typeof kind === 'string' ? kind : 'set');
const addDialog = (/** @type {unknown} */ kind) => G(`add-${kindOf(kind)}-modal`);

/** @type {Record<string, () => unknown>} */
const _captureMounts = {};
/**
 * The view that owns a capture dialog says how it mounts (generic/templates.js mountView): the dialog then
 * joins the page with its first opening, not with the view.
 * @param {string} kind @param {() => unknown} mount
 */
export function registerCapture(kind, mount) {
  _captureMounts[kind] = mount;
}

/**
 * @param {string} [kind]
 */
export function openCapture(kind) {
  _captureMounts[kindOf(kind)]?.();
  const dialog = addDialog(kind);
  // The purchase date is today and the currency that of the account, as long as nobody chooses otherwise.
  dialog?.querySelectorAll('input[data-today]').forEach(f => {
    if (f instanceof HTMLInputElement) {
      f.max = todayIso();
      if (!f.value) f.value = todayIso();
    }
  });
  dialog?.querySelectorAll('input[data-date-echo]').forEach(f => {
    if (f instanceof HTMLInputElement) echoDate(f);
  });
  const w = /** @type {HTMLSelectElement | null} */ (dialog?.querySelector('#add-currency') ?? null);
  if (w && !(/** @type {HTMLInputElement | null} */ (dialog?.querySelector('#add-price'))?.value))
    w.value = accountCurrency;
  dialog?.classList.add('open');
}

/**
 * @param {string} [kind]
 */
export function closeCapture(kind) {
  const dialog = addDialog(kind);
  dialog?.classList.remove('open');
  // Closed means discarded: a price from before would otherwise silently stick to the next set someone types in.
  dialog?.querySelector('form')?.reset();
}

/**
 * Skipped rows and hints go into the message, otherwise a patchy import looks complete.
 * @typedef {{ success: boolean, error?: string, added?: number, updated?: number, errors?: number,
 *   skipped?: number, skipped_hint?: string, [field: string]: unknown }} CsvResult
 * @param {{ field: string, path: string, fields?: Record<string, string>,
 *           show?: (running: boolean) => void, hints?: (d: CsvResult) => unknown[] }} o
 * @returns {Promise<CsvResult | null>} the response on success, otherwise null
 */
export async function uploadCsv(o) {
  const fi = G(o.field);
  if (!fi?.files?.[0]) return null;
  // These imports update existing entries and keep no journal to undo them: so they ask first.
  const go = await confirmDelete(
    tRaw('import.confirm_title'),
    tRaw('import.confirm_text', { file: fi.files[0].name }),
    'import',
    { button: 'import.confirm_btn', kind: 'bp' },
  );
  if (!go) {
    fi.value = '';
    return null;
  }
  const fd = new FormData();
  fd.append('file', fi.files[0]);
  for (const [k, v] of Object.entries(o.fields ?? {})) fd.append(k, v);
  o.show?.(true);
  /** @type {CsvResult} */
  const d = await api('POST', o.path, fd);
  fi.value = '';
  o.show?.(false);
  if (!d.success) {
    showError(d);
    return null;
  }
  const extra = (o.hints?.(d) ?? []).filter(Boolean);
  const extraText = [d.skipped_hint, ...extra].filter(Boolean).join(' — ');
  toast(
    tRaw('import.summary', {
      added: d.added,
      updated: d.updated,
      errors: counted('common.n_errors', Number(d.errors) || 0),
    }) + (extraText ? ` — ${extraText}` : ''),
    d.errors || d.skipped || extra.length ? 'info' : 'success',
  );
  return d;
}

registerActions({
  openCapture,
  closeCapture,
});
