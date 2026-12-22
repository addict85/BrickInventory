// The preview table of a BrickLink wanted list: per row what happens, and the corrections (part
// number, color, value) the user enters before writing. Holds the state of the open file.
import { registerActions } from '../core/registry.js';
import { t, tText } from '../../i18n.js';
import { colorName } from '../core/foreign-words.js';
import { escHex, rawHex, html, joinHtml } from '../core/escaping.js';
import { imageTag, placeholderContent, fullUrl, imgUrl } from '../generic/images.js';
import { byId, setHtml } from '../generic/dom.js';
import { loadBrickColors } from './brick-colors.js';
import { background } from '../generic/error-capture.js';
/**
 * @typedef {import('../../../frontend-types/contract').WantedXmlResult['items'][number]} Item
 * @typedef {import('../../../frontend-types/contract').WantedXmlResult} Report
 */

/** @param {Item} p a report row */
function outcomeTexts(p) {
  // The outcome in words, not just a color. In the preview "will be created", after import "created":
  // otherwise every row would still read in future tense after writing.
  const future = !!xmlState.report?.preview;
  const outcome =
    tText(p.outcome === 'created' && !future ? 'wanted.out_created_done' : `wanted.out_${p.outcome}`) || p.outcome;
  // `reason` is a German sentence for the log; the code gives the viewer's language when there is one.
  const reason = p.reason_code ? t(`wanted.reason_${p.reason_code}`, { blColor: p.bl_color }) : p.reason || '';
  return { outcome, reason };
}

/** @param {Item} p a report row */
function defaultConditionCell(p) {
  // The condition that gets created: from the file, else the account's default — with a note that it came
  // from there. Without the note, "Used" would read like a value from the file.
  const conditionValue =
    p.condition === 'N' || p.condition === 'U' ? p.condition : xmlState.report?.default_condition || null;
  const fromDefault = p.condition !== 'N' && p.condition !== 'U';
  return conditionValue
    ? html`<span class="cond-badge ${conditionValue === 'U' ? 'cond-used' : 'cond-new'}">${tText(conditionValue === 'U' ? 'common.condition_used' : 'common.condition_new')}</span>${fromDefault ? html`<div class="text-small">${tText('wanted.cond_default')}</div>` : ''}`
    : '';
}

/** @param {Item} p a report row @param {number} i */
function correctionCells(p, i) {
  const correction = xmlState.corrections.get(i) || {};

  // Here any deviation from the file counts as a correction (unlike the empty fields to the right). Each
  // field names column and item for screen readers.
  const id = p.bl_id;
  const field = (
    /** @type {string} */ name,
    /** @type {unknown} */ value,
    /** @type {import('../core/escaping.js').SafeHtml | ''} */ extra = '',
    width = 72,
    key = 'wanted.field_quantity',
  ) =>
    html`<input class="xml-field xml-field-number" data-change="wantedCorrectionValue" data-field="${name}" data-i="${i}" aria-label="${tText(key, { id })}"
       value="${value}" ${extra}
       data-width-px="${width}"
       />`;
  const quantityCell = field('quantity', correction.quantity ?? p.quantity, html`type="number" min="1" step="1"`);
  // The price per unit. Empty means "none" — then import fetches the market price, like MAXPRICE=-1 in
  // the file.
  const priceValue = correction.purchase_price !== undefined ? (correction.purchase_price ?? '') : (p.max_price ?? '');
  const priceCell = field(
    'purchase-price',
    priceValue,
    html`type="number" min="0" step="0.0001" placeholder="${tText('wanted.price_ph')}"`,
    96,
    'wanted.field_price',
  );
  // The condition as a choice with THREE options: the empty value isn't a gap, it's "the account's
  // default" — the same statement as CONDITION=X.
  const conditionNow = correction.condition !== undefined ? (correction.condition ?? '') : (p.condition ?? '');
  const option = (/** @type {string} */ w, /** @type {string} */ text) =>
    html`<option value="${w}"${conditionNow === w ? ' selected' : ''}>${text}</option>`;
  const conditionSelect = html`<select class="xml-field" data-change="wantedCorrectionValue" data-field="condition" data-i="${i}" aria-label="${tText('wanted.field_state', { id })}"
     >
      ${option('', tText('wanted.cond_default_opt'))}
      ${option('N', tText('common.condition_new'))}
      ${option('U', tText('common.condition_used'))}
    </select>`;
  return { quantityCell, priceCell, conditionSelect, conditionNow };
}

/** What a row shows. See the reasoning on ItemResult. */
/** @param {Item} p @param {number} i */
function row(p, i) {
  const image = p.image
    ? imageTag({ src: imgUrl(fullUrl(p.image), true), alt: '', class: 'image-40', ph: 'part' })
    : html`<span class="image-ph image-40" aria-hidden="true">${placeholderContent('part')}</span>`;
  const dot = p.color_hex
    ? html`<span class="color-dot dot-10 dot-gap"
        data-color-hex="${escHex(p.color_hex, 'var(--s300)')}"></span>`
    : '';
  const { outcome, reason } = outcomeTexts(p);
  const conditionCell = defaultConditionCell(p);
  const { quantityCell, priceCell, conditionSelect, conditionNow } = correctionCells(p, i);
  const correction = xmlState.corrections.get(i) || {};
  const id = p.bl_id;

  return html`<tr class="bg-subtle"${p.outcome === 'open' ? html`` : ''}>
    <td>${image}</td>
    <td class="mono-1">${p.bl_id}${p.rb_id && p.rb_id !== p.bl_id ? html`<div class="text-mut">→ ${p.rb_id}</div>` : ''}</td>
    <td class="fs-2">${p.name || ''}${p.name_guessed ? html`<div class="text-small">${tText('wanted.name_guessed')}</div>` : ''}</td>
    <td class="fs-2 nowrap">${dot}${p.color_name || ''}${p.bl_color !== null && !p.color_name ? html`<span class="text-mut">BL ${p.bl_color}</span>` : ''}</td>
    <td class="align-right">${quantityCell}</td>
    <td class="fs-1 nowrap">${conditionSelect}${conditionNow === '' && conditionCell ? html`<div class="space-top-2">${conditionCell}</div>` : ''}</td>
    <td class="align-right">${priceCell}</td>
    <td class="fs-1">${outcome}${reason ? html`<div class="text-small">${reason}</div>` : ''}</td>
    <td><input type="text" value="${correction.rb_id ?? ''}" placeholder="${tText('wanted.rb_id_ph')}" aria-label="${tText('wanted.field_rb', { id })}" class="xml-field xml-field-id"
      data-change="wantedCorrectionNumber" data-i="${i}" /></td>
    <td><select class="xml-field xml-field-select" data-change="wantedCorrectionColor" data-i="${i}" aria-label="${tText('wanted.field_color', { id })}"
     >
      <option value="">${tText('wanted.keep')}</option></select></td>
  </tr>`;
}

/** @param {Report} d */
export function drawTable(d) {
  const el = byId('wanted-xml-table');
  if (!el) return;
  const items = d.items || [];
  if (!items.length) {
    el.replaceChildren();
    return;
  }
  setHtml(
    el,
    html`<table class="dt fs-2" aria-label="${tText('wanted.preview_title')}"><thead><tr>
      <th>${tText('col.image_th')}</th>
      <th>BrickLink</th>
      <th>${tText('col.name')}</th>
      <th>${tText('col.color')}</th>
      <th>${tText('detail.qty')}</th>
      <th>${tText('common.condition')}</th>
      <th>${tText('detail.purchase_price')}</th>
      <th>${tText('wanted.col_outcome')}</th>
      <th>${tText('wanted.col_rb_id')}</th>
      <th>${tText('wanted.col_set_color')}</th>
    </tr></thead><tbody>${joinHtml(items.map(row))}</tbody></table>`,
  );
  background(fillColorChoices(), 'wanted-xml-table:fillColorChoices');
}

/** After drawing: the colors arrive over the network, and "unchanged" is the right default meanwhile. */
async function fillColorChoices() {
  const colors = await loadBrickColors();
  if (!colors?.length) return;
  const opts = colors.map(c => html`<option value="${c.id}" data-hex="${rawHex(c.hex)}">${colorName(c.name)}</option>`);
  for (const sel of /** @type {NodeListOf<HTMLSelectElement>} */ (
    byId('wanted-xml-table').querySelectorAll('select[data-change="wantedCorrectionColor"]')
  )) {
    const i = Number(sel.dataset.i);
    const chosen = xmlState.corrections.get(i)?.rb_color;
    setHtml(sel, html`<option value="">${tText('wanted.keep')}</option>${opts}`);
    if (chosen !== undefined && chosen !== null) sel.value = String(chosen);
  }
}

/** Remember an entered Rebrickable number (or clear the entry). @this {unknown} */
function wantedCorrectionNumber() {
  const el = this instanceof HTMLInputElement || this instanceof HTMLSelectElement ? this : null;
  if (!el) return;
  const i = Number(el.dataset.i);
  const value = el.value.trim();
  const k = { ...xmlState.corrections.get(i) };
  // An empty field means "enter nothing", not "delete the number": the server distinguishes `undefined`
  // (left alone) from `null` (explicitly cleared), and the first is meant here.
  if (value === '') delete k.rb_id;
  else k.rb_id = value;
  setCorrection(i, k);
}

/** @this {unknown} */
function wantedCorrectionColor() {
  const el = this instanceof HTMLInputElement || this instanceof HTMLSelectElement ? this : null;
  if (!el) return;
  const i = Number(el.dataset.i);
  const k = { ...xmlState.corrections.get(i) };
  if (el.value === '') delete k.rb_color;
  else k.rb_color = parseInt(el.value, 10);
  setCorrection(i, k);
}

/**
 * Nothing unusable is sent: the server would reject the whole correction, the color next to it too.
 * @type {Record<string, (k: Record<string, unknown>, p: Item, raw: string) => string | undefined>}
 */
const CORRECTION_FIELDS = {
  quantity: (k, p, raw) => {
    const m = parseInt(raw, 10);
    if (!Number.isFinite(m) || m < 1) return String(k.quantity ?? p.quantity);
    if (m === p.quantity) delete k.quantity;
    else k.quantity = m;
    return undefined;
  },
  condition: (k, p, raw) => {
    const w = raw === '' ? null : raw;
    if (w === (p.condition ?? null)) delete k.condition;
    else k.condition = w;
    return undefined;
  },
  'purchase-price': (k, p, raw) => {
    const old = p.max_price ?? null;
    // 0 means "none", like MAXPRICE=-1 in the file.
    const price = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(price) || price < 0) return String(k.purchase_price ?? old ?? '');
    const w = price > 0 ? price : null;
    if (w === old) delete k.purchase_price;
    else k.purchase_price = w;
    return undefined;
  },
};

/**
 * Compares with the report instead of checking for empty: typing the original back takes the correction back.
 * @this {unknown}
 */
function wantedCorrectionValue() {
  const el = this instanceof HTMLInputElement || this instanceof HTMLSelectElement ? this : null;
  if (!el) return;
  const i = Number(el.dataset.i);
  const name = el.dataset.field;
  const p = xmlState.report?.items?.[i];
  if (!p) return;
  const k = { ...xmlState.corrections.get(i) };
  const raw = el.value.trim();

  const apply = CORRECTION_FIELDS[name ?? ''];
  if (!apply) return;
  const restore = apply(k, p, raw);
  if (restore !== undefined) {
    el.value = restore;
    return;
  }
  setCorrection(i, k);
}

/** @param {number} i @param {Record<string, string | number | null>} k */
function setCorrection(i, k) {
  if (Object.keys(k).length === 0) xmlState.corrections.delete(i);
  else xmlState.corrections.set(i, k);
  const button = byId('wanted-xml-write');
  if (button) {
    // The count on the button, so it's visible that corrections travel with it — otherwise it stays a
    // promise you can only check afterwards.
    button.textContent = xmlState.corrections.size
      ? `${tText('settings.wanted_write')} (${xmlState.corrections.size})`
      : tText('settings.wanted_write');
  }
}

registerActions({ wantedCorrectionColor, wantedCorrectionValue, wantedCorrectionNumber });

/** The file stays in memory until the import and is sent again with the corrections, so the server never
 * keeps someone else's file. */
export const xmlState = {
  /** @type {File | null} */
  file: null,
  /** @type {Map<number, Record<string, string | number | null>>} */
  corrections: new Map(),
  /** @type {Report | null} */
  report: null,
};
