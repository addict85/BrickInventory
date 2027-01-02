import { genuine, registerActions } from '../core/registry.js';
import { tText } from '../../i18n.js';
import { colorName } from '../core/foreign-words.js';
import { api } from '../generic/api.js';
import { ico, byId, insertHtml, reportHits, setHtml, queryOne } from '../generic/dom.js';
import { fmtDate } from '../generic/format.js';
import { toast, showError } from '../generic/messages.js';
import { html, joinHtml } from '../core/escaping.js';
import { withStepUp } from '../generic/confirm-prompt.js';
import { emit } from '../core/events.js';
import { loadGuard } from '../core/load-guard.js';
import { viewState } from '../core/view-state.js';
import { listPager } from './list-pager.js';
import { frameEmpty, frameFailed } from './view-frame.js';

// Trash: the server keeps a snapshot on deletion (src/inventory/trash/trash.ts); shown, restored or removed here.

// The browser gets the stored kinds until API version 3 (src/contract/version.ts), then the English ones.
// German on purpose: stored trash kinds (src/contract/inventory.ts)
const ICON = { set: 'set', teil: 'part', figur: 'minifig', part: 'part', minifig: 'minifig' };

/**
 * Identical sets of two accounts looked the same; account and quantity distinguish them, also in the buttons' names.
 * @param {import('../../../frontend-types/contract').TrashEntry} e
 * @param {Map<number, string>} accounts name per account, empty without a household
 */
function row(e, accounts) {
  const deadline = fmtDate(e.purge_at);
  const account = accounts.get(e.user_id);
  const color = e.color_name ? colorName(e.color_name) : '';
  const was = [e.number, e.label, color, tText('trash.quantity', { n: e.count }), account].filter(Boolean).join(' · ');
  return html`<div class="pk-row" data-pk-id="${e.id}">
    <span aria-hidden="true">${ico(ICON[e.type] || 'delete')}</span>
    <span class="pk-name"><span class="pk-nr">${e.number}</span>
      ${e.label ? html`${' · '}${e.label}` : ''}
      ${color ? html`${' · '}${color}` : ''}
      <span>${' · '}${tText('trash.quantity', { n: e.count })}</span>
      ${account ? html`<span>${' · '}${account}</span>` : ''}</span>
    <span class="pk-deadline">${tText('trash.until', { date: deadline })}</span>
    <button class="btn btn-secondary btn-sm" data-click="restoreFromTrash" data-arg="${e.id}" aria-label="${tText('trash.restore_was', { was })}">${tText('trash.restore')}</button>
    <button class="btn btn-danger btn-sm" data-click="deleteFromTrashPermanently"${genuine()} data-arg="${e.id}" aria-label="${tText('trash.delete_final_was', { was })}">${tText('trash.delete_final')}</button>
  </div>`;
}

/** Name per account, only in the household: with one account the name would be the same on every row. */
async function accountsNames() {
  const d = await api('GET', '/v2/sets/household-members');
  const m = d?.success ? d.members : [];
  return new Map(
    m.length > 1 ? m.map(k => [k.id, k.is_self ? `${k.username} ${tText('household.me')}` : k.username]) : [],
  );
}

const TRASH_PAGE_SIZE = 100;
/** The most entries the server sends at once (src/inventory/trash/trash.ts). */
const TRASH_AT_MOST = 500;
const trashState = viewState(() => ({
  /** Name per account for the rows of a further page. @type {Map<number, string>} */
  accounts: new Map(),
}));
const trashGuard = loadGuard();
/** @typedef {import('../../../frontend-types/contract').TrashEntry} TrashEntry */
/** @param {TrashEntry[]} entries */
const rows = entries => joinHtml(entries.map(e => row(e, trashState.accounts)));
const query = () => byId('trash-search')?.value.trim() ?? '';

/** @param {URLSearchParams} page @param {AbortSignal} signal */
function requestTrash(page, signal) {
  const p = new URLSearchParams(page);
  if (query()) p.set('search', query());
  return api('GET', `/v2/trash?${p}`, null, { signal });
}

const trashPager = listPager({
  view: 'trash',
  list: 'trash-list',
  end: 'trash-end',
  size: TRASH_PAGE_SIZE,
  guard: trashGuard,
  request: requestTrash,
  entries: d => d.entries ?? [],
  arrived: d => insertHtml(byId('trash-list'), 'beforeend', rows(d.entries ?? [])),
  spinner: true,
});

/** How many there are in all: a full trash loads in pages, and its end is far down. @param {number} total */
function showTotal(total) {
  const searched = query();
  const count = byId('trash-count');
  if (count) {
    count.hidden = !total;
    count.textContent = tText(searched ? 'match.entries' : 'trash.total', { n: total });
  }
  if (searched) {
    reportHits(total ? tText('match.entries', { n: total }) : tText('common.no_hits', { query: searched }));
    return;
  }
  // "Empty the trash" clears every entry, so it only follows the whole list.
  for (const id of ['trash-empty', 'trash-search-row']) {
    const el = byId(id);
    if (el) el.hidden = !total;
  }
}

/** @param {string} [focusAfter] identifier of the entry just removed: the focus goes to its neighbor. */
export async function loadTrash(focusAfter) {
  const list = byId('trash-list');
  if (!list) return;
  const before = focusAfter
    ? [...list.querySelectorAll('.pk-row')].findIndex(el => el.getAttribute('data-pk-id') === focusAfter)
    : -1;
  // After one entry left, the list comes back as long as it was, or the reader would lose the place.
  const size =
    before < 0 ? TRASH_PAGE_SIZE : Math.min(TRASH_AT_MOST, Math.max(TRASH_PAGE_SIZE, trashPager.state.shown));
  trashGuard.start();
  trashPager.reset();
  const answer = await trashGuard.whenCurrent(
    Promise.all([requestTrash(trashPager.nextPage(size), trashGuard.signal()), accountsNames()]),
  );
  if (!answer) return;
  const [d, accounts] = answer;
  if (frameFailed(list, d, { again: 'loadTrash', title: tText('trash.load_error') })) return;
  trashState.accounts = accounts;
  const entries = d.entries || [];
  if (entries.length) setHtml(list, rows(entries));
  else if (query())
    frameEmpty(list, { ico: 'search', title: tText('common.no_hits', { query: query() }), compact: true });
  else frameEmpty(list, { ico: 'delete', titleKey: 'trash.empty', compact: true });
  trashPager.took(d);
  showTotal(d.total ?? entries.length);
  trashPager.watch();
  if (before < 0) return;
  const shown = list.querySelectorAll('.pk-row');
  const neighbor = shown[Math.min(before, shown.length - 1)];
  const next = neighbor?.querySelector('button') ?? list.querySelector('.voucher-empty');
  if (next instanceof HTMLElement) next.focus();
}

/** The field comes with the page's markup, after this file; debounced like the other lists' search. */
export function wireTrashSearch() {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let clock;
  byId('trash-search')?.addEventListener('input', () => {
    clearTimeout(clock);
    clock = setTimeout(() => loadTrash(), 250);
  });
}

/** Reload everything a restore may have changed. */
function loadInventoryNew() {
  emit('stockChanged');
}

/** @param {(number | string)[]} ids */
async function restore(ids) {
  for (const id of ids) {
    const d = await api('POST', `/v2/trash/${id}/restore`);
    if (!d?.success) {
      showError(d);
      return false;
    }
  }
  return true;
}

/** @param {string} id */
async function restoreFromTrash(id) {
  if (!(await restore([id]))) return;
  // The "undo" of the same deletion would have nothing left to restore.
  for (const t of document.querySelectorAll('#toasts [data-trash]'))
    if (t.getAttribute('data-trash')?.split(',').includes(String(id))) t.remove();
  toast(tText('trash.restored'), 'success');
  loadInventoryNew();
  await loadTrash(String(id));
}

/** Irreversible, so the server wants a fresh proof as for emptying; its dialog is the only question.
 * @param {string} id */
async function deleteFromTrashPermanently(id) {
  const d = await withStepUp(proof => api('DELETE', `/v2/trash/${id}`, proof), 'password', 'code', {
    title: tText('trash.delete_final'),
    text: tText('common.delete_text'),
    confirm: tText('confirm.btn.permanently_delete'),
  });
  if (!d) return;
  if (!d.success) {
    showError(d);
    return;
  }
  await loadTrash(String(id));
}

/** Final for every entry, so the server wants a fresh proof; its dialog is the only question. */
async function emptyTrash() {
  const d = await withStepUp(proof => api('DELETE', '/v2/trash', proof), 'password', 'code', {
    title: tText('trash.clear'),
    text: tText('trash.clear_confirm'),
    confirm: tText('confirm.btn.trash_empty'),
  });
  if (!d) return;
  if (!d.success) {
    showError(d);
    return;
  }
  await loadTrash();
}

/**
 * The focus goes to the restored entry once the reloaded list shows it. The list redraws once more
 * (prices, second load): until the deadline it takes the focus back unless someone has moved on.
 * @param {string} sel
 */
function focusIfPresent(sel) {
  const end = Date.now() + 5000;
  const attempt = () => {
    const el = queryOne(`#app .tab.active :is(${sel})`);
    const active = document.activeElement;
    const lost = !active || active === document.body || active.matches('#app .tab.active h1, #toasts *');
    if (el && active !== el && lost) el.focus();
    if (Date.now() < end && (lost || active === el)) setTimeout(attempt, 100);
  };
  attempt();
}

/**
 * The success message after deleting, with "undo".
 * @param {string} message
 * @param {{trash?: number[]}} response the response of the DELETE
 * @param {() => unknown} [after] what to redraw afterwards, e.g. the open set detail
 * @param {string} [focus] selector of the entry that gets the focus after restoring
 */
export function deletedWithUndo(message, response, after, focus) {
  const ids = response?.trash || [];
  const el = toast(
    message,
    'success',
    ids.length
      ? {
          text: tText('trash.undo'),
          undo: true,
          stays: true,
          fn: async () => {
            if (!(await restore(ids))) return;
            toast(tText('trash.restored'), 'success');
            loadInventoryNew();
            after?.();
            if (focus) focusIfPresent(focus);
          },
        }
      : undefined,
  );
  if (el && ids.length) el.dataset.trash = ids.join(',');
}

registerActions({ loadTrash: () => loadTrash(), restoreFromTrash, deleteFromTrashPermanently, emptyTrash });
