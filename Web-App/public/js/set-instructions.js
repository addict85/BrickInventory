// A set's building instructions in its detail: the list, upload of an own PDF, deleting and
// fetching again. After a change the detail reopens (targets.js), so it shows the server's state.
import { emit } from './events.js';
import { registerActions, genuine } from './registry.js';
import { loggedInAccount, openSet } from './state.js';
import { esc, html, safeUrl, rawHtml } from './escaping.js';
import { api } from './api.js';
import { G, ico, setHtml, newTabHint } from './dom.js';
import { toast } from './messages.js';
import { deleteFinal } from './deletion.js';
import { t, tRaw } from '../i18n.js';
import { jumpTo } from './targets.js';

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

/** @param {import('../../frontend-types/contract').Instruction[]} instr @param {string} sn
 * @param {'none' | 'pending' | 'unreachable'} [fetch] */
export function renderInstructions(instr, sn, fetch) {
  const items = instr
    .map(i => {
      const href = i.local_path || i.url;
      const isLocal = !!i.local_path;
      // Uploaded by hand or imported automatically? The server says so (is_manual, see
      // mergeInstructions in src/instructions/instructions.ts). Previously the rule lived here as a
      // path comparison — a second version of the same question that the Android app could not rebuild at all.
      const isUpload = !!i.is_manual;
      const label = esc(i.description) || t('instr.label');
      // Local files (PDF/image) open in the in-app viewer; external URLs open in a new tab.
      const link = isLocal
        ? html`<a href="${safeUrl(href)}" data-click="openPdfViewerLink" data-arg="${href}" data-arg2="${i.description || ''}" data-style="cursor:pointer">${rawHtml(label)}</a>`
        : html`<a href="${safeUrl(href)}" target="_blank" rel="noopener">${rawHtml(label)}${newTabHint()}</a>`;
      // The kind as text, not only as colour or icon: “manual” can be deleted, the other two cannot.
      const kind = isUpload ? 'manual' : isLocal ? 'local' : 'external';
      const badgeIco = isUpload ? 'file' : isLocal ? 'save' : 'globe';
      return html`<div class="ii" id="instr-${i.id}">
      ${link}
      <span class="ii-kind ii-kind-${kind}">${ico(badgeIco)}<span>${tRaw(`instr.badge_${kind}`)}</span></span>
      ${isUpload ? html`<button type="button" class="ii-remove" data-click="delInstr"${genuine()} data-arg="${sn}" data-arg2="${i.id}" title="${tRaw('instr.delete_tooltip')}" aria-label="${tRaw('instr.delete_tooltip')}">${ico('delete')}</button>` : ''}
    </div>`;
    })
    .join('');

  const uploadForm = html`
    <div id="instr-upload-form" data-style="margin-top:10px;padding:10px;background:var(--s50);border:1px dashed var(--bdr);border-radius:8px">
      <div data-style="font-size:var(--fs-1);font-weight:600;color:var(--mut);margin-bottom:7px">${tRaw('instr.upload_title')}</div>
      <div data-style="display:flex;gap:6px;flex-wrap:wrap;align-items:flex-end">
        <div data-style="flex:1;min-width:140px">
          <label for="instr-desc" class="field-title-small">${tRaw('instr.desc_placeholder')}</label>
          <input type="text" id="instr-desc" />
        </div>
        <label class="btn bs btn-sm cursor-pointer">
          ${ico('file')} ${tRaw('instr.choose_file')}
          <input type="file" id="instr-file" accept=".pdf,.jpg,.jpeg,.png" class="file-hidden" data-change="uploadInstr" data-arg="${sn}" />
        </label>
      </div>
      <div id="instr-upload-status" role="status" data-style="font-size:var(--fs-1);margin-top:6px;color:var(--mut)"></div>
    </div>`;

  setHtml(
    G('m-instr'),
    html`
    <div class="row flex-wrap items-center" data-style="margin:12px 0 7px;gap:8px">
      <h3 class="area-title" data-style="margin:0">${tRaw('instr.section_title')} ${instr.length ? html`(${instr.length})` : ''}</h3>
      ${loggedInAccount?.isAdmin || !instr.some(i => !i.is_manual) ? html`<button data-click="redownloadInstr" data-arg="${sn}" class="btn bs btn-sm" data-style="margin-left:8px;font-size:var(--fs-0);padding:3px 8px">${tRaw('instr.reload')}</button>` : ''}
    </div>
    ${items ? rawHtml(items) : html`<div data-style="color:var(--mut);font-size:var(--fs-2)" role="status">${emptyText(fetch)}</div>`}
    ${uploadForm}`,
  );
}

/**
 * Draws the list; without automatic instructions it then asks why (still searching, source unreachable)
 * and draws again, as long as the same detail is still open.
 * @param {import('../../frontend-types/contract').Instruction[]} instr @param {string} sn
 * @param {() => boolean} stillOpen
 */
export function showInstructions(instr, sn, stillOpen) {
  renderInstructions(instr, sn);
  if (instr.some(i => !i.is_manual)) return;
  api('GET', `/v2/sets/${sn}/instructions/fetch`).then(f => {
    if (f?.success && stillOpen() && G('set-modal')?.classList.contains('open')) renderInstructions(instr, sn, f.state);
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
      status.style.color = 'var(--r500)';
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
