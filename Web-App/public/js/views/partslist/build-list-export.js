// The build list as a PDF (a background job on the server) and as a BrickLink wanted list (XML)
// of the parts that are missing from the own stock.
import { registerActions } from '../../core/registry.js';
import { t, tRaw } from '../../../i18n.js';
import { errorMessage, api, apiRaw, stream } from '../../generic/api.js';
import { G, buttonBusy, queryAll } from '../../generic/dom.js';
import { toast } from '../../generic/messages.js';
import { buildWantedXmlPieces } from '../../components/bricklink-xml.js';

import { buildList } from '../../components/build-list-state.js';

/** @typedef {import('../../components/build-list-state.js').PlPart} PlPart */
/** @typedef {import('../../components/build-list-state.js').MissingPart} MissingPart */

async function plExportPdf() {
  if (!buildList.parts?.length) return;
  const btn = G('btn-pl-pdf');
  // The release remembers the label instead of setting it anew at the end: here '📄 PDF' stood as a
  // literal, although the button carries a data-i18n in the markup.
  const free = btn ? buttonBusy(btn, tRaw('pdf.creating')) : () => {};
  try {
    const pdfParts = buildList.parts.map(p => ({
      part_number: p.part_number,
      bl_part_number: p.bl_part_number || p.part_number,
      part_name: p.part_name,
      color_name: p.color_name,
      color_hex: p.color_hex,
      color_id: p.color_id,
      quantity: p.quantity,
      image_url: p.image_url,
      image_local: p.image_local || null,
      is_fig: p.is_fig || false,
    }));

    // Step 1: start the async PDF job
    const startResp = await apiRaw('POST', '/v2/sets/partslist-pdf', {
      body: { sets: buildList.sets, parts: pdfParts },
    });
    if (!startResp.ok) throw new Error(`HTTP ${startResp.status}`);
    const { jobId } = await startResp.json();
    if (!jobId) throw new Error(tRaw('pdf.no_job_id'));

    // Step 2: SSE instead of polling — the result comes immediately when finished. Fallback to polling if EventSource
    // is not available.
    if (btn) btn.textContent = tRaw('pdf.loading_images');
    await /** @type {Promise<void>} */ (
      new Promise((resolve, reject) => {
        let settled = false;
        // Countdown of the estimated remaining time (from etaSeconds from the server).
        /** @type {number | null} */
        let etaTimer = null;
        /** @type {number} */
        let etaRemaining = 0;
        const stopEta = () => {
          if (etaTimer) {
            clearInterval(etaTimer);
            etaTimer = null;
          }
        };
        const startEta = (/** @type {number} */ sec) => {
          if (etaTimer || !sec || sec <= 0) return;
          etaRemaining = sec;
          const tick = () => {
            if (btn)
              btn.textContent = etaRemaining > 0 ? tRaw('pdf.eta', { sec: etaRemaining }) : tRaw('pdf.almost_done');
            if (etaRemaining > 0) etaRemaining--;
          };
          tick();
          etaTimer = setInterval(tick, 1000);
        };
        const finish = (/** @type {string | null} */ err) => {
          stopEta();
          if (!settled) {
            settled = true;
            err ? reject(new Error(err)) : resolve();
          }
        };

        const trySSE = () => {
          const s = stream(`/v2/sets/partslist-pdf/stream/${jobId}`, {
            event: ({ status, error, etaSeconds }) => {
              if (status === 'running' && etaSeconds != null) startEta(etaSeconds);
              if (status === 'done') {
                s?.close();
                finish(null);
              } else if (status === 'error') {
                s?.close();
                finish(error || tRaw('pdf.server_error'));
              }
            },
            error: () => {
              if (!settled) pollPdfStatus(jobId, btn, finish, startEta);
            },
          });
          if (!s) pollPdfStatus(jobId, btn, finish, startEta);
        };
        trySSE();
      })
    );

    // Step 3: Download
    const dlResp = await apiRaw('GET', `/v2/sets/partslist-pdf/download/${jobId}`);
    if (!dlResp.ok) throw new Error(tRaw('pdf.download_error', { status: dlResp.status }));
    const blob = await dlResp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'parts-list.pdf';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast(tRaw('pdf.created'), 'success');
  } catch (e) {
    console.error('PDF error:', e);
    toast(tRaw('pdf.error_prefix') + ' ' + errorMessage(e), 'error');
  } finally {
    free();
  }
}

// Polling fallback for the PDF export (only if EventSource is not available).
/**
 * @param {string} jobId @param {HTMLElement | null} _btn
 * @param {(err: string | null) => void} finish @param {(sec: number) => void} startEta
 */
async function pollPdfStatus(jobId, _btn, finish, startEta) {
  const deadline = Date.now() + 10 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 1500));
    try {
      const r = await apiRaw('GET', `/v2/sets/partslist-pdf/status/${jobId}`);
      // An error status (job unknown, server gone) ends the waiting right away.
      if (!r.ok) {
        finish(tRaw('pdf.server_error'));
        return;
      }
      const { status, error, etaSeconds } = await r.json();
      if (status === 'running' && etaSeconds != null && startEta) startEta(etaSeconds);
      if (status === 'done') {
        finish(null);
        return;
      }
      if (status === 'error') {
        finish(error || t('pdf.server_error'));
        return;
      }
    } catch (e) {
      finish(errorMessage(e));
      return;
    }
  }
  finish(tRaw('pdf.timeout'));
}

/** What is missing according to the table (demand minus available), with BrickLink color. */
function missingParts() {
  // Collect all fields "available" from the table
  const inputs = /** @type {HTMLInputElement[]} */ (queryAll('.pl-have-input'));
  /** @type {MissingPart[]} */
  const missing = [];
  inputs.forEach(inp => {
    const need = parseInt(inp.dataset.need ?? '', 10) || 0;
    const have = parseInt(inp.value, 10) || 0;
    const diff = need - have;
    if (diff > 0) {
      const rbColor = parseInt(inp.dataset.rbColor ?? '', 10) || 0;
      // `data-color` is empty if the catalog knows no BrickLink color
      // (see plRenderTable). The map is asked once more, because it may not yet have been loaded when the table
      // was drawn.
      const raw = inp.dataset.color;
      const fromCard = buildList.rbToBl[rbColor];
      const blColor = fromCard ?? (raw === '' || raw === undefined ? null : parseInt(raw, 10));
      missing.push({
        type: inp.dataset.type || 'P',
        part: inp.dataset.part ?? '',
        color: blColor != null && Number.isFinite(blColor) ? blColor : null,
        colorName: inp.dataset.colorName || '',
        qty: diff,
      });
    }
  });
  return missing;
}

/** @param {Record<string, MissingPart>} blMap @param {string} key @param {MissingPart} item */
function addMissing(blMap, key, item) {
  const there = blMap[key];
  if (there) there.qty += item.qty;
  else blMap[key] = item;
}

/** The parts of a minifig; false if they could not be read (then the whole figure goes on the list).
 * @param {Record<string, MissingPart>} blMap @param {MissingPart} m */
async function addMinifigParts(blMap, m) {
  try {
    const dp = await api('GET', `/v2/minifigs/${encodeURIComponent(m.part)}/parts`);
    if (!dp?.success || !dp.parts?.length) return false;
    // MinifigParts does not name the fields of a row; this is how src/minifigs delivers them.
    const parts =
      /** @type {{ part_number: string, bl_part_number?: string | null, color_id: number, bl_color_id?: number | null, quantity?: number }[]} */ (
        dp.parts
      );
    for (const p of parts) {
      const blNum = p.bl_part_number || p.part_number;
      // The same rule as in the table: no mapping means UNKNOWN, not "take the
      // Rebrickable number".
      const blColId = p.bl_color_id ?? buildList.rbToBl[p.color_id] ?? null;
      const qty = parseInt(String(p.quantity || 1), 10) * m.qty;
      addMissing(blMap, `P|${blNum}|${blColId}`, { type: 'P', part: blNum, color: blColId, qty });
    }
    return true;
  } catch (_) {
    return false;
  }
}

/** Resolve figures into their parts and add up identical BrickLink number+color.
 * @param {MissingPart[]} missing @returns {Promise<MissingPart[]>} */
async function resolveMinifigs(missing) {
  // Expand minifigs into individual parts and deduplicate by BL-ID + color
  /** @type {Record<string, MissingPart>} key "kind|part number|color" */
  const blMap = {};
  for (const m of missing) {
    if (m.type !== 'M') addMissing(blMap, `P|${m.part}|${m.color || 0}`, { ...m });
    else if (!(await addMinifigParts(blMap, m)))
      // Fallback: add whole minifig
      addMissing(blMap, `M|${m.part}|0`, { type: 'M', part: m.part, color: 0, qty: m.qty });
  }
  return Object.values(blMap);
}

/** One chunk in a new tab (for copying), several as downloads. @param {string[]} pieces */
function deliverWantedXml(pieces) {
  if (pieces.length === 1) {
    const blob = new Blob([pieces[0]], { type: 'text/plain; charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const tab = window.open(url, '_blank');
    if (!tab) {
      const a = document.createElement('a');
      a.href = url;
      a.download = 'bricklink-wanted.xml';
      a.click();
      toast(tRaw('pdf.popup_blocked'), 'info');
    } else {
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
  } else {
    for (const [i, part] of pieces.entries()) {
      const url = URL.createObjectURL(new Blob([part], { type: 'text/plain; charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `bricklink-wanted-${i + 1}.xml`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
  }
}

async function plExportBricklink() {
  // Ensure BL color mapping is loaded (may be empty if plGenerate was called before sync)
  if (!Object.keys(buildList.rbToBl).length) {
    try {
      const cm = await api('GET', '/v2/parts/bl-color-map');
      if (cm?.success && cm.map) buildList.rbToBl = /** @type {Record<string, number>} */ (cm.map);
    } catch (_) {}
  }
  const condition = G('pl-bl-condition')?.value || 'X';
  const missing = missingParts();
  if (!missing.length) {
    toast(tRaw('pl.none_missing'), 'info');
    return;
  }

  const expanded = await resolveMinifigs(missing);

  // Items without a known BrickLink color do not go along, they are named: a guessed color orders
  // the wrong part, and one only notices at the parcel. Figures (type M) have no color and are never
  // affected.
  const withoutColor = expanded.filter(m => m.type !== 'M' && (m.color === null || m.color === undefined));
  const exportable = expanded.filter(m => !withoutColor.includes(m));

  const pieces = buildWantedXmlPieces(exportable.map(m => ({ ...m, condition })));

  // BrickLink rejects a file above BL_UPLOAD_MAX_BYTES entirely. One chunk opens in the tab for copying as
  // before; several are downloaded — one tab per chunk would be a popup storm.
  deliverWantedXml(pieces);

  toast(tRaw('pl.bl_exported', { n: exportable.length }), 'success');
  if (pieces.length > 1) toast(tRaw('pl.bl_split', { n: pieces.length }), 'info');
  // Last and as a message of its own, so that it does not get lost next to the success message: what is missing has to be
  // read.
  if (withoutColor.length) {
    toast(
      tRaw('pl.bl_no_color', {
        n: withoutColor.length,
        list:
          withoutColor
            .slice(0, 5)
            .map(m => (m.colorName ? `${m.part} (${m.colorName})` : m.part))
            .join(', ') + (withoutColor.length > 5 ? ' …' : ''),
      }),
      'error',
    );
  }
}

registerActions({ plExportPdf, plExportBricklink });
