// What leaves the voucher list: a card's PDF, all cards as one PDF, number or PIN to the
// clipboard, and the setting to remove emptied cards.
import { registerActions } from '../../core/registry.js';
import { tText } from '../../../i18n.js';
import { api, apiRaw } from '../../generic/api.js';
import { elementById } from '../../generic/dom.js';
import { toast, showError } from '../../generic/messages.js';
import { openPdfViewer } from '../../generic/pdfviewer.js';
import { settingsSnapshot } from '../../core/state.js';
import { vouchers, fetchPlaintext, revealing } from '../../components/voucher-list.js';

/**
 * The PDF in the instructions' viewer, as in the Android app: it can display and download, two
 * buttons of its own for that would be duplicates.
 */
/** @param {string} id */
async function openVoucherPdf(id) {
  const g = vouchers().find(x => String(x.id) === String(id));
  const f = await pdfTicket(`/v2/vouchers/${id}/pdf-grant`);
  if (!f) return;
  const r = await apiRaw('GET', `/v2/vouchers/${id}/pdf?ticket=${encodeURIComponent(f.ticket)}`, {
    signal: f.deadline,
  });
  if (!r.ok) {
    showError(await r.json().catch(() => null));
    return;
  }
  const data = await r.arrayBuffer();
  openPdfViewer(URL.createObjectURL(new Blob([data], { type: 'application/pdf' })), g ? g.number : 'PDF', {
    data,
    fileName: `voucher-${id}.pdf`,
  });
}

/**
 * Confirmation, then a ticket for exactly one fetch of the PDF (60 s).
 * @param {string} path
 */
async function pdfTicket(path) {
  const d = await revealing(proof => api('POST', path, proof));
  if (!d?.success) {
    if (d) showError(d);
    return null;
  }
  // After the deadline the ticket no longer applies; a hanging fetch then aborts.
  return { ticket: d.ticket, deadline: AbortSignal.timeout(d.valid_seconds * 1000) };
}

/**
 * Copy number or PIN, raw instead of grouped: the spaces are a reading aid at the checkout, a
 * payment field does not accept them. navigator.clipboard needs HTTPS, hence the fallback.
 */
/** @param {string} id @param {string} field */
async function copyVoucher(id, field) {
  const g = vouchers().find(x => String(x.id) === String(id));
  if (!g) return;
  const k = await fetchPlaintext(g.id);
  if (!k) return;
  const value = field === 'pin' ? k.pin || '' : String(k.number);
  if (!value) return;
  let worked = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      worked = true;
    }
  } catch {
    worked = false;
  }
  if (!worked) {
    try {
      const smallField = document.createElement('textarea');
      smallField.value = value;
      // Outside the view (.copy-buffer) instead of hidden: a hidden element cannot be selected, and
      // without a selection execCommand copies nothing.
      smallField.className = 'copy-buffer';
      document.body.appendChild(smallField);
      smallField.select();
      worked = document.execCommand('copy');
      smallField.remove();
    } catch {
      worked = false;
    }
  }
  toast(
    tText(worked ? (field === 'pin' ? 'vouchers.copied_pin' : 'vouchers.copied_number') : 'vouchers.copy_error'),
    worked ? 'success' : 'error',
  );
}

/**
 * All vouchers as one PDF, via fetch instead of a link: the header X-Voucher-Findings names the vouchers whose
 * amount could not be replaced — an <a href> would throw away exactly this information.
 */
async function exportVouchers() {
  const f = await pdfTicket('/v2/vouchers/export/pdf-grant');
  if (!f) return;
  toast(tText('vouchers.export_running'), 'info');
  try {
    const r = await apiRaw('GET', `/v2/vouchers/export/pdf?ticket=${encodeURIComponent(f.ticket)}`, {
      signal: f.deadline,
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      showError(d);
      return;
    }
    const blob = await r.blob();
    /** @type {{ total?: number, open?: number, ids?: number[] }} */
    let findings = {};
    try {
      findings = JSON.parse(r.headers.get('X-Voucher-Findings') || '{}');
    } catch {
      /* without findings the PDF is fine anyway */
    }

    // Download via a short-lived object URL: the name comes from the Content-Disposition if it
    // is readable, otherwise from the date.
    const name =
      (r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] ||
      `brickinventory-vouchers-${new Date().toISOString().slice(0, 10)}.pdf`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    const done = tText('vouchers.export_done', { n: findings.total ?? vouchers().length });
    if (!findings.open) {
      toast(done, 'success');
    } else {
      const ids = new Set(findings.ids);
      const numbers = vouchers().filter(v => ids.has(v.id));
      // The header names only the first ones of many.
      const more = findings.open > numbers.length ? ' …' : '';
      // tText: a toast is plain text, t() would show 9&#39;325.
      toast(
        `${done} — ${tText('vouchers.export_open', { n: findings.open })}: ${numbers.map(v => v.number).join(', ')}${more}`,
        'info',
      );
    }
  } catch {
    showError(null);
  }
}

/** The account's switch: the server removes cards at 0.00 after a balance query (button or night).
 * The box follows the server: until it answers it still shows the old state. */
async function saveRemoveEmpty() {
  const box = elementById('vouchers-remove-empty', HTMLInputElement);
  if (!box) return;
  const want = box.checked;
  box.checked = !want;
  const value = want ? '1' : '0';
  const d = await api('PUT', '/v2/settings', { remove_empty_vouchers: value });
  if (d?.success) {
    box.checked = want;
    if (settingsSnapshot) settingsSnapshot.remove_empty_vouchers = value;
  }
  toast(d?.success ? tText('settings.saved') : d?.error || tText('settings.error'), d?.success ? 'success' : 'error');
}

registerActions({ openVoucherPdf, copyVoucher, exportVouchers, saveRemoveEmpty });
