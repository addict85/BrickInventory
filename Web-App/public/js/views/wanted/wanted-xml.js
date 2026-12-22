// BrickLink wanted lists: a preview to correct, then the import for sets, parts and figures.
import { emit } from '../../core/events.js';
import { registerActions } from '../../core/registry.js';
import { tText } from '../../../i18n.js';
import { counted } from '../../generic/format.js';
import { html } from '../../core/escaping.js';
import { apiRaw } from '../../generic/api.js';
import { ico, byId, setHtml } from '../../generic/dom.js';
import { toast, showError } from '../../generic/messages.js';
import { drawTable, xmlState } from '../../components/wanted-xml-table.js';
import { viewState } from '../../core/view-state.js';
import { mountView } from '../../generic/templates.js';
import wantedXmlTemplate from '../../../../views/wanted/wanted-xml.html';

mountView(wantedXmlTemplate);
/** @typedef {import('../../components/wanted-xml-table.js').Item} Item */
/** @typedef {import('../../components/wanted-xml-table.js').Report} Report */

/** Why the Rebrickable stage ended early; the remaining items stayed open. */
const RB_CANCEL_REASON = /** @type {const} */ ({
  quota: 'wanted.rb_stopped_quota',
  no_key: 'wanted.rb_stopped_key',
  failure: 'wanted.rb_stopped_error',
});
const wantedXmlState = viewState(() => ({
  /**
   * Is a request already running? A second click is not harmless: the write step adds onto that day's
   * existing entry, so a duplicate request would double the quantities.
   */
  busy: false,
}));

/**
 * Which buttons are usable, derived in one place from _busy, xmlState.file and xmlState.report: two assignments to the
 * same button would overwrite each other once the release-after-run came in.
 */
function updateButtons() {
  const write = byId('wanted-xml-write');
  const reload = byId('wanted-xml-new');
  // Write only once a preview is showing: after writing, `preview` is
  // false, and a second click would be a second import.
  if (write) write.disabled = wantedXmlState.busy || !xmlState.report?.preview;
  // Reloading needs the file — it's gone after writing.
  if (reload) reload.disabled = wantedXmlState.busy || !xmlState.file;
}

// ── IMPORT ─────────────────────────────────────────────────────────────────

/** File chosen (in one of the three tabs) → fetch the preview. @this {unknown} */
async function wantedXmlSelected() {
  const el = this instanceof HTMLInputElement ? this : null;
  if (!el?.files?.[0]) return;
  // No new file while an import runs; the <label> button cannot be disabled, so it is refused here.
  if (wantedXmlState.busy) {
    toast(tText('import.running'), 'info');
    el.value = '';
    return;
  }
  xmlState.file = el.files[0];
  // Clear the field: otherwise the SAME file wouldn't fire a change event the second time, and the dialog
  // wouldn't reopen.
  el.value = '';
  xmlState.corrections = new Map();
  byId('wanted-xml-modal').classList.add('open');
  await read(false);
}

function closeWantedXml() {
  byId('wanted-xml-modal').classList.remove('open');
  xmlState.file = null;
  xmlState.report = null;
  xmlState.corrections = new Map();
  // With no file and no report both buttons are dead — the next preview re-enables them.
  updateButtons();
}

/** Read again — e.g. after turning on "ask Rebrickable". */
async function rereadWantedXml() {
  await read(false);
}

/** Actually write now. */
async function writeWantedXml() {
  await read(true);
}

/**
 * One path for both steps, so the preview never promises what the import does not do.
 * @param {boolean} write
 */
async function read(write) {
  if (!xmlState.file || wantedXmlState.busy) return;
  wantedXmlState.busy = true;
  updateButtons();
  try {
    await readReally(write);
  } finally {
    // ALWAYS release, even if something threw: a lock left stuck after an error makes the dialog unusable
    // until it's closed — and looks like a hung import.
    wantedXmlState.busy = false;
    updateButtons();
  }
}

/**
 * Two phases with a line, so one knows what is being waited for.
 * @param {{phase:string,done:number,total:number}|null} state null hides it
 */
function drawProgress(state) {
  const box = byId('wanted-xml-progress');
  if (!box) return;
  if (!state?.total) {
    box.hidden = true;
    return;
  }
  const share = Math.max(0, Math.min(100, Math.round((state.done / state.total) * 100)));
  box.hidden = false;
  const bar = byId('wanted-xml-bar');
  if (bar) bar.style.width = share + '%';
  // The same number for screen readers too: a bar that only grows wider is no information for them.
  byId('wanted-xml-bar-wrap')?.setAttribute('aria-valuenow', String(share));
  const txt = byId('wanted-xml-progress-text');
  if (txt) {
    // tText, not t: the target is textContent, and t() escapes for HTML — the escaping would show up as
    // literal characters (test/ui/frontend-escaping.test.js).
    txt.textContent = tText(state.phase === 'rebrickable' ? 'wanted.progress_rb' : 'wanted.progress_write', {
      done: state.done,
      total: state.total,
    });
  }
}

/**
 * Read the response line by line (NDJSON) and fill the bar as it goes; the last line is the report.
 * Without response.body (the fetch stand-in in tests) the fallback reads everything as one JSON value.
 * @param {Response} r
 * @returns {Promise<Partial<Report> & { success?: boolean, error?: string }>} the report (the last line)
 */
async function readStream(r) {
  if (!r.body?.getReader) return await r.json().catch(() => ({}));
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  let last = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    rest += decoder.decode(value, { stream: true });
    // The last line of a chunk is often cut off — it stays in `rest` until its newline arrives. Without
    // this, a report spanning two TCP packets would break mid-JSON.
    const lines = rest.split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) last = reportLine(line) ?? last;
  }
  return parsedLine(rest) ?? last ?? {};
}

/** A progress line draws the bar; any other line is the newest report. @param {string} line */
function reportLine(line) {
  const o = parsedLine(line);
  if (!o?.progress) return o;
  drawProgress(o.progress);
  return null;
}

/** null for an empty or incomplete line. @param {string} line */
function parsedLine(line) {
  if (!line.trim()) return null;
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/** The index travels WITH it: a list may contain the same item twice, and a key built from number and
 * color would then hit both. Kind and number are the server's cross-check. */
function correctionsJson() {
  return JSON.stringify(
    [...xmlState.corrections.entries()].map(([index, k]) => ({
      index: Number(index),
      bl_id: xmlState.report?.items?.[index]?.bl_id ?? '',
      kind: xmlState.report?.items?.[index]?.kind ?? 'part',
      ...k,
    })),
  );
}

/** What gets reloaded depends on WHAT the list contained — and the report knows that better than the
 * button it came from: a wanted list may mix parts, figures AND sets. @param {Report} d the report */
function afterWrite(d) {
  toast(
    tText('import.summary', {
      added: d.created,
      updated: d.topped_up,
      errors: counted('common.n_errors', Number(d.failed) || 0),
    }),
    d.failed ? 'info' : 'success',
  );
  const kinds = new Set((d.items || []).map((/** @type {{ kind: string }} */ x) => x.kind));
  if (kinds.has('part')) emit('manualPartsChanged');
  if (kinds.has('fig')) emit('figsChanged');
  if (kinds.has('set')) emit('collectionLoad');
  xmlState.file = null;
  xmlState.corrections = new Map();
}

/**
 * The actual run. Separate so the lock in read() has a try/finally.
 * @param {boolean} write
 */
async function readReally(write) {
  const tab = byId('wanted-xml-table');
  const report = byId('wanted-xml-report');
  if (report) report.textContent = tText('import.running');
  if (!write && tab) tab.replaceChildren();

  const fd = new FormData();
  if (xmlState.file) fd.append('file', xmlState.file);
  if (write && xmlState.corrections.size) fd.append('corrections', correctionsJson());
  const p = new URLSearchParams();
  if (write) p.set('write', '1');
  if (byId('wanted-rb')?.checked) p.set('rebrickable', '1');
  // Progress costs nothing when nobody's watching — but here somebody is, so always.
  p.set('stream', '1');

  drawProgress(null);
  let d;
  try {
    const r = await apiRaw('POST', `/v2/wanted-list/import/xml?${p}`, { body: fd });
    d = await readStream(r);
  } catch {
    d = {};
  }
  drawProgress(null);
  if (!d?.success) {
    if (report) report.textContent = '';
    showError(d);
    return;
  }
  // success means the server sent the whole report.
  const resultReport = /** @type {Report} */ (/** @type {unknown} */ (d));
  xmlState.report = resultReport;
  drawSummary(resultReport);
  drawTable(resultReport);
  if (write) afterWrite(resultReport);
}

/** @param {Parameters<typeof drawSummary>[0]} d */
function openPoints(d) {
  const foreign = Object.entries(d.foreign_types ?? {});
  return html`${d.open?.length ? html`<div>${ico('warning')} <strong>${d.open.length}</strong> ${tText('settings.wanted_open')}</div>` : ''}
      ${d.color_pending ? html`<div>${ico('warning')} <strong>${d.color_pending}</strong> ${tText('settings.wanted_color_open')}</div>` : ''}
      ${foreign.length ? html`<div>${ico('warning')} ${tText('settings.wanted_other_kinds')}: ${foreign.map(([k, n]) => `${k}=${n}`).join(', ')}</div>` : ''}`;
}

/** @param {Parameters<typeof drawSummary>[0]} d */
function warnings(d) {
  return html`${d.rebrickable?.aborted ? html`<div>${ico('warning')} ${tText(RB_CANCEL_REASON[d.rebrickable.aborted])}</div>` : ''}
      ${d.corrections?.rejected?.length ? html`<div>${ico('warning')} <strong>${d.corrections.rejected.length}</strong> ${tText('wanted.corrections_rejected')}</div>` : ''}
      ${d.aborted ? html`<div>${ico('warning')} ${tText('wanted.cancelled')}</div>` : ''}`;
}

/** @param {Parameters<typeof drawSummary>[0]} d */
function written(d) {
  return html`<div class="space-top-04"><strong>${d.created}</strong> ${tText('settings.wanted_written')}${d.topped_up ? html`, ${d.topped_up} ${tText('wanted.topped_up')}` : ''}${d.failed ? html`, ${d.failed} ${tText('settings.wanted_errors')}` : ''}</div>`;
}

/** The summary above the table. */
/** @param {Report} d */
function drawSummary(d) {
  const el = byId('wanted-xml-report');
  if (!el) return;
  // The stages separately and in words rather than colors: red and green are hard to tell apart for
  // some, and "probably" has to be said, not implied.
  const stage = (/** @type {string} */ k, /** @type {string} */ text) =>
    d.levels?.[k] ? html`<div>• ${text}: <strong>${d.levels[k]}</strong></div>` : '';
  byId('wanted-xml-sub').textContent = xmlState.file?.name || '';
  // Button state comes from updateButtons() — see its reasoning there.
  updateButtons();
  setHtml(
    el,
    html`
    <div class="framed-box">
      <div><strong>${d.parsed}</strong> ${tText('settings.wanted_read')}${d.preview ? html` — ${tText('settings.wanted_preview_only')}` : ''}</div>
      ${stage('mapped', tText('settings.wanted_s1'))}
      ${stage('same_number', tText('settings.wanted_s2'))}
      ${stage('catalog_match', tText('settings.wanted_s3'))}
      ${stage('rebrickable', tText('settings.wanted_s4'))}
      ${stage('corrected', tText('wanted.s_corrected'))}
      ${openPoints(d)}
      ${d.rebrickable ? html`<div>${tText('settings.wanted_rb_asked')}: ${d.rebrickable.asked} → ${d.rebrickable.found}</div>` : ''}
      ${warnings(d)}
      ${!d.preview ? written(d) : ''}
    </div>`,
  );
}

byId('wanted-xml-modal')?.addEventListener('click', e => e.target === e.currentTarget && closeWantedXml());

// Names below are registry-exposed (data-click/data-change in index.html) — kept unchanged.
registerActions({
  wantedXmlSelected,
  rereadWantedXml,
  closeWantedXml,
  writeWantedXml,
});
