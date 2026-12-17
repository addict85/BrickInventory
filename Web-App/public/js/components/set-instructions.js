// A set's building instructions in its detail: the list, upload of an own PDF, deleting and
// fetching again. After a change the detail reopens (targets.js), so it shows the server's state.
import { emit } from '../core/events.js';
import { registerActions, genuine } from '../core/registry.js';
import { loggedInAccount, openSet } from '../core/state.js';
import { html } from '../core/escaping.js';
import { api } from '../generic/api.js';
import { G, ico, setHtml, setTone } from '../generic/dom.js';
import { toast } from '../generic/messages.js';
import { deleteFinal } from './deletion.js';
import { tRaw } from '../../i18n.js';
import { jumpTo } from '../core/targets.js';
import { instructionRow } from './instruction-row.js';
import { isGuest } from '../core/share-mode.js';
import { isOffline } from '../generic/connection.js';

/** Without instructions the server says why: still searching, the source unreachable, or none exist.
 * @param {'none' | 'pending' | 'unreachable' | undefined} fetch */
const emptyText = fetch =>
  tRaw(
    fetch === 'unreachable'
      ? 'instr.fetch_unreachable'
      : fetch === 'pending'
        ? 'instr.fetch_pending'
        : 'instr.none_auto',
  );

/** @param {import('../../../frontend-types/contract').Instruction[]} instr @param {string} sn
 * @param {'none' | 'pending' | 'unreachable'} [fetch] */
function renderInstructions(instr, sn, fetch) {
  // A share's guest reads the list: the server names each file by its guest route (src/shares/views.ts),
  // and there is nothing to fetch again, upload or remove.
  const guest = isGuest();
  // Uploaded by hand or imported automatically? The server says so (is_manual, mergeInstructions in
  // src/instructions/instructions.ts); only an own upload can be removed.
  const items = instr.map(i =>
    instructionRow(
      {
        id: i.id,
        description: i.description,
        href: i.local_path || i.url,
        file: !!i.local_path,
        manual: !!i.is_manual,
      },
      i.is_manual && !guest
        ? html`<button type="button" class="ii-remove" data-click="delInstr"${genuine()} data-arg="${sn}" data-arg2="${i.id}" title="${tRaw('instr.delete_tooltip')}" aria-label="${tRaw('instr.delete_tooltip')}">${ico('delete')}</button>`
        : '',
    ),
  );

  const uploadForm = guest
    ? ''
    : html`
    <div class="instr-upload" id="instr-upload-form">
      <div class="instr-label">${tRaw('instr.upload_title')}</div>
      <div class="row gap-6 flex-wrap items-end">
        <div class="grow min-w-140">
          <label for="instr-desc" class="field-title-small">${tRaw('instr.desc_placeholder')}</label>
          <input type="text" id="instr-desc" />
        </div>
        <label class="btn bs btn-sm cursor-pointer">
          ${ico('file')} ${tRaw('instr.choose_file')}
          <input type="file" id="instr-file" accept=".pdf,.jpg,.jpeg,.png" class="file-hidden" data-change="uploadInstr" data-arg="${sn}" />
        </label>
      </div>
      <div class="text-small space-top-6" id="instr-upload-status" role="status"></div>
    </div>`;

  // The empty text is no live region (role=status): it would be read out on every open of a detail.
  // The title with the count is the section's summary (index.html, #m-sec-instr).
  G('m-instr-count').textContent = instr.length ? `(${instr.length})` : '';
  setHtml(
    G('m-instr'),
    html`
    <div class="row flex-wrap items-center instr-head">
      ${!guest && (loggedInAccount?.isAdmin || !instr.some(i => !i.is_manual)) ? html`<button data-click="redownloadInstr" data-arg="${sn}" class="btn bs btn-sm btn-mini">${tRaw('instr.reload')}</button>` : ''}
    </div>
    ${items.length ? items : html`<div class="text-medium instr-empty">${emptyText(fetch)}</div>`}
    ${uploadForm}`,
  );
}

/**
 * Draws the list; without automatic instructions it then asks why (still searching, source unreachable)
 * and draws again, as long as the same detail is still open.
 * @param {import('../../../frontend-types/contract').Instruction[]} instr @param {string} sn
 * @param {() => boolean} stillOpen
 */
export function showInstructions(instr, sn, stillOpen) {
  // Offline nothing could have been found: the list says so instead of "none found".
  // Why none came is the owner's question (and a lookup on his behalf), not a guest's.
  const asks = !isGuest() && !instr.some(i => !i.is_manual);
  renderInstructions(instr, sn, asks && isOffline() ? 'unreachable' : undefined);
  if (!asks || isOffline()) return;
  api('GET', `/v2/sets/${sn}/instructions/fetch`).then(f => {
    if (!stillOpen() || !G('set-modal')?.classList.contains('open')) return;
    if (f?.success) renderInstructions(instr, sn, f.state);
    else if (f?.networkError) renderInstructions(instr, sn, 'unreachable');
  });
}

/** @param {string} sn @param {string} instrId */
async function delInstr(sn, instrId) {
  const d = await deleteFinal({
    title: tRaw('instr.delete_title'),
    text: tRaw('instr.delete_text'),
    icon: 'file',
    request: () => api('DELETE', `/v2/sets/${sn}/instructions/${instrId}`),
  });
  if (!d) return;
  toast(tRaw('instr.deleted'), 'success');
  jumpTo('setDetail', sn);
}

/**
 * @param {string} sn
 */
async function uploadInstr(sn) {
  const fi = G('instr-file');
  const file = fi.files?.[0];
  if (!file) return;
  const status = G('instr-upload-status');
  status.textContent = tRaw('common.uploading');
  const fd = new FormData();
  fd.append('file', file);
  const desc = G('instr-desc').value.trim();
  if (desc) fd.append('description', desc);
  try {
    const d = await api('POST', `/v2/sets/${sn}/instructions/upload`, fd);
    if (d.success) {
      toast(tRaw('instr.uploaded'), 'success');
      jumpTo('setDetail', sn);
    } else {
      status.textContent = d.error || tRaw('settings.error');
      setTone(status, 'error');
    }
  } catch {
    status.textContent = tRaw('common.network_error');
  }
}

/**
 * @param {string} sn
 */
async function redownloadInstr(sn) {
  toast(tRaw('instr.loading'), 'info');
  const d = await api('POST', `/v2/sets/${sn}/instructions`);
  if (d.success) {
    if (!d.job_id) toast(tRaw('instr.loaded', { count: d.instructions.length }), 'success');
    if (openSet) {
      jumpTo('setDetail', sn);
    }
    emit('metricsLoad');
  } else toast(d.error, 'error');
}

registerActions({ delInstr, redownloadInstr, uploadInstr });
