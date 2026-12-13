// Wanted lists from BrickLink: first a preview like the parts list, where you can correct entries and
// add Rebrickable numbers, then the import — for sets, parts and figures, wherever the items show up
// afterwards.
import { emit } from '../../core/events.js';
import { registerActions } from '../../core/registry.js';
import { tRaw } from '../../../i18n.js';
import { counted } from '../../generic/format.js';
import { html } from '../../core/escaping.js';
import { apiRaw } from '../../generic/api.js';
import { ico, G, XML_ICON_SVG, setHtml } from '../../generic/dom.js';
import { toast, showError } from '../../generic/messages.js';
import { drawTable, xmlState } from '../../components/wanted-xml-table.js';
import { viewState } from '../../core/view-state.js';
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
  const write = G('wanted-xml-write');
  const reload = G('wanted-xml-new');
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
  // While an import is running, don't accept a new file: it would swap out xmlState.file mid-write. The button
  // next to it can be disabled, but this one is a <label> around a hidden field — it never turns grey, so
  // the input is rejected here instead.
  if (wantedXmlState.busy) {
    toast(tRaw('import.running'), 'info');
    el.value = '';
    return;
  }
  xmlState.file = el.files[0];
  // Clear the field: otherwise the SAME file wouldn't fire a change event the second time, and the dialog
  // wouldn't reopen.
  el.value = '';
  xmlState.corrections = new Map();
  G('wanted-xml-modal').classList.add('open');
  await read(false);
}

function closeWantedXml() {
  G('wanted-xml-modal').classList.remove('open');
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
 * The one path to the server, for both steps.
 *
 * Two separate paths could have drifted apart — then the preview would promise something the import
 * doesn't do. The same reasoning applies server-side in the wanted list import.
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
 * Set or hide the progress bar. It distinguishes two phases (asking Rebrickable, writing), with a line
 * underneath — a bar with no label would leave open what you're waiting for.
 * @param {{phase:string,done:number,total:number}|null} state
 *   null hides it (before the first run, after the last).
 */
function drawProgress(state) {
  const box = G('wanted-xml-progress');
  if (!box) return;
  if (!state?.total) {
    box.hidden = true;
    return;
  }
  const share = Math.max(0, Math.min(100, Math.round((state.done / state.total) * 100)));
  box.hidden = false;
  const bar = G('wanted-xml-bar');
  if (bar) bar.style.width = share + '%';
  // The same number for screen readers too: a bar that only grows wider is no information for them.
  G('wanted-xml-bar-wrap')?.setAttribute('aria-valuenow', String(share));
  const txt = G('wanted-xml-progress-text');
  if (txt) {
    // tRaw, not t: the target is textContent, and t() escapes for HTML — the escaping would show up as
    // literal characters (test/ui/frontend-escaping.test.js).
    txt.textContent = tRaw(state.phase === 'rebrickable' ? 'wanted.progress_rb' : 'wanted.progress_write', {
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
    for (const line of lines) {
      if (!line.trim()) continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      if (o.progress) {
        drawProgress(o.progress);
        continue;
      }
      last = o;
    }
  }
  if (rest.trim()) {
    try {
      last = JSON.parse(rest);
    } catch {
      /* incomplete */
    }
  }
  return last ?? {};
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
    tRaw('import.summary', {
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
  const tab = G('wanted-xml-table');
  const report = G('wanted-xml-report');
  if (report) report.textContent = tRaw('import.running');
  if (!write && tab) tab.replaceChildren();

  const fd = new FormData();
  if (xmlState.file) fd.append('file', xmlState.file);
  if (write && xmlState.corrections.size) fd.append('corrections', correctionsJson());
  const p = new URLSearchParams();
  if (write) p.set('write', '1');
  if (G('wanted-rb')?.checked) p.set('rebrickable', '1');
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

/** The summary above the table. */
/** @param {Report} d */
function drawSummary(d) {
  const el = G('wanted-xml-report');
  if (!el) return;
  // The stages separately and in words rather than colors: red and green are hard to tell apart for
  // some, and "probably" has to be said, not implied.
  const stage = (/** @type {string} */ k, /** @type {string} */ text) =>
    d.levels?.[k] ? html`<div>• ${text}: <strong>${d.levels[k]}</strong></div>` : '';
  G('wanted-xml-sub').textContent = xmlState.file?.name || '';
  // Button state comes from updateButtons() — see its reasoning there.
  updateButtons();
  setHtml(
    el,
    html`
    <div class="framed-box">
      <div><strong>${d.parsed}</strong> ${tRaw('settings.wanted_read')}${d.preview ? html` — ${tRaw('settings.wanted_preview_only')}` : ''}</div>
      ${stage('mapped', tRaw('settings.wanted_s1'))}
      ${stage('same_number', tRaw('settings.wanted_s2'))}
      ${stage('catalog_match', tRaw('settings.wanted_s3'))}
      ${stage('rebrickable', tRaw('settings.wanted_s4'))}
      ${stage('corrected', tRaw('wanted.s_corrected'))}
      ${d.open?.length ? html`<div>${ico('warning')} <strong>${d.open.length}</strong> ${tRaw('settings.wanted_open')}</div>` : ''}
      ${d.color_pending ? html`<div>${ico('warning')} <strong>${d.color_pending}</strong> ${tRaw('settings.wanted_color_open')}</div>` : ''}
      ${
        Object.keys(d.foreign_types || {}).length
          ? html`<div>${ico('warning')} ${tRaw('settings.wanted_other_kinds')}: ${Object.entries(d.foreign_types ?? {})
              .map(([k, n]) => `${k}=${n}`)
              .join(', ')}</div>`
          : ''
      }
      ${d.rebrickable ? html`<div>${tRaw('settings.wanted_rb_asked')}: ${d.rebrickable.asked} → ${d.rebrickable.found}</div>` : ''}
      ${d.rebrickable?.aborted ? html`<div>${ico('warning')} ${tRaw(RB_CANCEL_REASON[d.rebrickable.aborted])}</div>` : ''}
      ${d.corrections?.rejected?.length ? html`<div>${ico('warning')} <strong>${d.corrections.rejected.length}</strong> ${tRaw('wanted.corrections_rejected')}</div>` : ''}
      ${d.aborted ? html`<div>${ico('warning')} ${tRaw('wanted.cancelled')}</div>` : ''}
      ${!d.preview ? html`<div class="space-top-04"><strong>${d.created}</strong> ${tRaw('settings.wanted_written')}${d.topped_up ? html`, ${d.topped_up} ${tRaw('wanted.topped_up')}` : ''}${d.failed ? html`, ${d.failed} ${tRaw('settings.wanted_errors')}` : ''}</div>` : ''}
    </div>`,
  );
}

G('wanted-xml-modal')?.addEventListener('click', e => e.target === e.currentTarget && closeWantedXml());

// Attach the icon here once to all three buttons instead of three times in the HTML. Into its own <span>
// with no data-i18n: the translation sets textContent and would throw it away on a language switch.
for (const el of document.querySelectorAll('[data-wanted-icon]')) setHtml(el, XML_ICON_SVG);

// Names below are registry-exposed (data-click/data-change in index.html) — kept unchanged.
registerActions({
  wantedXmlSelected,
  rereadWantedXml,
  closeWantedXml,
  writeWantedXml,
});
