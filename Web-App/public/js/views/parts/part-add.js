import { closeCapture, registerCapture } from '../../components/components.js';
import { uploadCsv } from '../../components/csv-upload.js';
import { registerActions } from '../../core/registry.js';
import { t, tText } from '../../../i18n.js';
import { colorName } from '../../core/foreign-words.js';
import { rawHex, html } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { byId, setHtml, setTone } from '../../generic/dom.js';
import { amountFromField, quantityFromField, purchaseDateValid } from '../../generic/form.js';
import { toast } from '../../generic/messages.js';
import { csvImportStatus, priceOriginHint } from '../../components/manual-items.js';
import { loadBrickColors } from '../../components/brick-colors.js';
import { emit, subscribe } from '../../core/events.js';
import { applyStyles } from '../../core/styles.js';
import { emptyLocationField, selectedOwner, selectedStorage } from '../../components/account-locations.js';
import { registerView } from '../../core/view-hooks.js';
import { viewState } from '../../core/view-state.js';
import { mountView } from '../../generic/templates.js';
import addPartTemplate from '../../../../views/parts/add-part.html';

registerCapture('part', () => mountView(addPartTemplate));
// The dialog joins the page with its first opening; its controls and color list are filled then.
subscribe('templateMounted', id => {
  if (id !== 'add-part-modal') return;
  byId('btn-add-part')?.addEventListener('click', addFromDialog);
  if (partAddState.brickColors.length) renderColorDropdown();
});

/** @typedef {import('../../../../frontend-types/contract').BrickColor} BrickColor */
const partAddState = viewState(() => ({
  // Capture a part by hand: form at the top of the parts tab, color selection and CSV import.
  /** @type {BrickColor[]} */
  brickColors: [],
}));

/** Inline add-part form (at the very top of the parts tab): its color list. */
async function fillColorDropdown() {
  const colors = await loadBrickColors();
  if (!colors.length || colors === partAddState.brickColors) return;
  partAddState.brickColors = colors;
  renderColorDropdown();
}

function updateColorDot() {
  const sel = byId('ap-color-select');
  const dot = byId('ap-color-dot');
  if (!sel || !dot) return;
  const hex = sel.options[sel.selectedIndex]?.dataset.hex;
  // Through the checked runtime attribute (styles.js): the hex comes from the catalog, not from the source.
  dot.setAttribute('data-color-hex', hex ? '#' + hex : 'var(--s200)');
  applyStyles(dot);
}

function renderColorDropdown() {
  const sel = byId('ap-color-select');
  if (!sel) return;
  // data-name stays the English Rebrickable name for BrickLink matching; only the text is translated.
  setHtml(
    sel,
    html`${html`<option value="">${tText('parts.no_color_dash')}</option>`}${partAddState.brickColors.map(c => html`<option value="${c.id}" data-name="${(c.name || '').replace(/"/g, '&quot;')}" data-hex="${rawHex(c.hex)}">${colorName(c.name)}</option>`)}`,
  );
}

/** "No color" is null, not 0: 0 is black at Rebrickable. With 0 for both, the server looked for
 * no color image for black parts and showed the generic one, mostly white. @param {Field | null} colorSel */
function selectedColor(colorSel) {
  const rawColor = colorSel?.value ?? '';
  const colorId = String(rawColor).trim() === '' ? null : parseInt(rawColor, 10) || 0;
  const colorOpt = colorSel?.options[colorSel.selectedIndex];
  return { colorId, colorName: colorOpt?.dataset.name || null, colorHex: colorOpt?.dataset.hex || null };
}

/** Report the saved part and empty the form for the next one. @param {import('../../../../frontend-types/api').ApiResponse<'POST', '/v2/parts'>} d @param {HTMLElement} res
 * @param {Field | null} colorSel */
function partAdded(d, res, colorSel) {
  const hintT = priceOriginHint(d.price_from_condition);
  setTone(res, 'ok');
  res.textContent =
    `${d.part_number} ${d.action === 'added' ? t('common.added') : t('common.updated')}` + (hintT ? ` — ${hintT}` : '');
  closeCapture('part');
  toast(res.textContent.replace(/^\u2705\s*/, ''), 'success');
  byId('ap-num-inline').value = '';
  byId('ap-qty-inline').value = '1';
  byId('ap-price-inline').value = '';
  byId('ap-date').value = '';
  emptyLocationField('ap-storage');
  if (colorSel) colorSel.selectedIndex = 0;
  emit('manualPartsChanged');
  // See the figure capture above: a sentence takes longer than a check mark.
  setTimeout(
    () => {
      res.textContent = '';
    },
    hintT ? 9000 : 3000,
  );
}

async function addFromDialog() {
  const num = byId('ap-num-inline')?.value.trim();
  const res = byId('ap-inline-result');
  setTone(res, 'error');
  if (!num) {
    res.textContent = tText('parts.number_required');
    return;
  }
  const colorSel = byId('ap-color-select');
  const { colorId, colorName, colorHex } = selectedColor(colorSel);
  const price = amountFromField('ap-price-inline');
  const dateOk = purchaseDateValid('ap-date');
  const quantity = quantityFromField('ap-qty-inline');
  if (!price.ok || !quantity.ok || !dateOk) return;
  const btn = byId('btn-add-part');
  btn.disabled = true;
  btn.textContent = '…';
  setTone(res, 'mut');
  res.textContent = tText('adding.progress');
  const d = await api('POST', '/v2/parts', {
    part_number: num,
    color_id: colorId,
    color_name: colorName,
    color_hex: colorHex,
    quantity: quantity.value,
    unit_price: price.value,
    condition: byId('ap-condition')?.value || 'N',
    acquired_at: byId('ap-date')?.value || null,
    owner_user_id: selectedOwner('ap-owner'),
    storage: selectedStorage('ap-storage'),
  });
  btn.disabled = false;
  btn.textContent = tText('gallery.add.submit');
  if (d.success) partAdded(d, res, colorSel);
  else {
    setTone(res, 'error');
    res.textContent = d.error || tText('settings.error');
  }
}

// CSV import
async function importPartsCsv() {
  const d = await uploadCsv({
    field: 'part-csv-file',
    path: '/v2/parts/import/csv',
    show: l => csvImportStatus('part-csv-status', l ? 'running' : 'hide', tText('import.running')),
    after: () => emit('manualPartsChanged'),
  });
  if (d) emit('manualPartsChanged');
}

byId('btn-csv-template').onclick = e => {
  e.preventDefault();
  const csv =
    'part_number,quantity,color_id,color_name,unit_price,condition,acquired_at\n3001,5,4,Red,,N,2024-01-15\n3003,2,0,White,0.15,U,\n';
  const a = document.createElement('a');
  a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
  a.download = 'parts-template.csv';
  a.click();
};

// ── Register handlers with the dispatcher (see js/core/registry.js) ─────────────
registerActions({
  importPartsCsv,
  updateColorDot,
});

// The add form's color list; loaded once, then cached.
registerView('parts', { open: fillColorDropdown });
