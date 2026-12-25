// A set's building instructions in its detail: the list, upload of an own PDF, deleting and
// fetching again. After a change the detail reopens (targets.js), so it shows the server's state.
import { emit } from '../core/events.js';
import { registerActions, genuine } from '../core/registry.js';
import { loggedInAccount, openSet } from '../core/state.js';
import { html } from '../core/escaping.js';
import { api } from '../generic/api.js';
import { byId, ico, setHtml, setTone } from '../generic/dom.js';
import { toast } from '../generic/messages.js';
import { deleteFinal } from './deletion.js';
import { tText } from '../../i18n.js';
import { jumpTo } from '../core/targets.js';
import { instructionRow } from './instruction-row.js';
import { isGuest } from '../core/share-mode.js';
import { isOffline } from '../generic/connection.js';

/** Without instructions the server says why: still searching, the source unreachable, or none exist.
 * @param {'none' | 'pending' | 'unreachable' | undefined} fetch */
const emptyText = fetch =>
  tText(
    fetch === 'unreachable'
      ? 'instr.fetch_unreachable'
      : fetch === 'pending'
        ? 'instr.fetch_pending'
        : 'instr.none_auto',
  );

/** @param {import('../../../frontend-types/contract').Instruction[]} instr @param {string} sn
 * @param {'none' | 'pending' | 'unreachable'} [fetch] */
function renderInstructions(instr, sn, fetch) {
  // A share's guest reads the list: the server names each file by its guest route (src/shares/views/views.ts),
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
        ? html`<button type="button" class="ii-remove" data-click="delInstr"${genuine()} data-arg="${sn}" data-arg2="${i.id}" title="${tText('instr.delete_tooltip')}" aria-label="${tText('instr.delete_tooltip')}">${ico('delete')}</button>`
        : '',
    ),
  );

  const uploadForm = guest
    ? ''
    : html`
    <div class="instr-upload" id="instr-upload-form">
      <div class="instr-label">${tText('instr.upload_title')}</div>
      <div class="row gap-6 flex-wrap items-end">
        <div class="grow min-w-140">
          <label for="instr-desc" class="field-title-small">${tText('instr.desc_placeholder')}</label>
          <input type="text" id="instr-desc" />
        </div>
        <label class="btn btn-secondary btn-sm cursor-pointer">
          ${ico('file')} ${tText('instr.choose_file')}
          <input type="file" id="instr-file" accept=".pdf,.jpg,.jpeg,.png" class="file-hidden" data-change="uploadInstr" data-arg="${sn}" />
        </label>
      </div>
      <div class="text-small space-top-6" id="instr-upload-status" role="status"></div>
    </div>`;

  // The empty text is no live region (role=status): it would be read out on every open of a detail.
  // The title with the count is the section's summary (index.html, #m-sec-instr).
  byId('m-instr-count').textContent = instr.length ? `(${instr.length})` : '';
  setHtml(
    byId('m-instr'),
    html`
    <div class="row flex-wrap items-center instr-head">
      ${!guest && (loggedInAccount?.isAdmin || !instr.some(i => !i.is_manual)) ? html`<button data-click="redownloadInstr" data-arg="${sn}" class="btn btn-secondary btn-sm btn-mini">${tText('instr.reload')}</button>` : ''}
    </div>
    ${items.length ? items : html`<div class="text-medium instr-empty">${emptyText(fetch)}</div>`}
    ${uploadForm}`,
  );
}

/**
 * Without automatic instructions it asks why and redraws while the same detail is open.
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
    if (!stillOpen() || !byId('set-modal')?.classList.contains('open')) return;
    if (f?.success) renderInstructions(instr, sn, f.state);
    else if (f?.networkError) renderInstructions(instr, sn, 'unreachable');
  });
}

/** @param {string} sn @param {string} instrId */
async function delInstr(sn, instrId) {
  const d = await deleteFinal({
    title: tText('instr.delete_title'),
    text: tText('instr.delete_text'),
    icon: 'file',
    request: () => api('DELETE', `/v2/sets/${sn}/instructions/${instrId}`),
  });
  if (!d) return;
  toast(tText('instr.deleted'), 'success');
  jumpTo('setDetail', sn);
}

/**
 * @param {string} sn
 */
async function uploadInstr(sn) {
  const fi = byId('instr-file');
  const file = fi.files?.[0];
  if (!file) return;
  const status = byId('instr-upload-status');
  status.textContent = tText('common.uploading');
  const fd = new FormData();
  fd.append('file', file);
  const desc = byId('instr-desc').value.trim();
  if (desc) fd.append('description', desc);
  try {
    const d = await api('POST', `/v2/sets/${sn}/instructions/upload`, fd);
    if (d.success) {
      toast(tText('instr.uploaded'), 'success');
      jumpTo('setDetail', sn);
    } else {
      status.textContent = d.error || tText('settings.error');
      setTone(status, 'error');
    }
  } catch {
    status.textContent = tText('common.network_error');
  }
}

/**
 * @param {string} sn
 */
async function redownloadInstr(sn) {
  toast(tText('instr.loading'), 'info');
  const d = await api('POST', `/v2/sets/${sn}/instructions`);
  if (d.success) {
    if (!d.job_id) toast(tText('instr.loaded', { count: d.instructions.length }), 'success');
    if (openSet) {
      jumpTo('setDetail', sn);
    }
    emit('metricsLoad');
  } else toast(d.error, 'error');
}

registerActions({ delInstr, redownloadInstr, uploadInstr });
