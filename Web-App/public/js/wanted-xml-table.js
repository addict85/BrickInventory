// The preview table of a BrickLink wanted list: per row what happens, and the corrections (part
// number, color, value) the user enters before writing. Holds the state of the open file.
import { registerActions } from './registry.js';
import { t, tRaw, colorName } from '../i18n.js';
import { escHex, rawHex, esc, html, rawHtml, joinHtml } from './escaping.js';
import { imageTag, placeholderContent, fullUrl, imgUrl } from './images.js';
import { G, setHtml } from './dom.js';
import { loadBrickColors } from './brick-colors.js';
import { background } from './error-capture.js';
/**
 * The server's report (WantedXmlResult). The contract does not yet name the per-item fields the table
 * shows, so src/wanted writes them here.
 * @typedef {import('../../frontend-types/contract').WantedXmlResult['items'][number] & {
 *   image?: string | null, blColor?: number | null, colorHex?: string | null, colorName?: string | null,
 *   reason?: string | null, reasonCode?: string | null, maxPrice?: number | null, name?: string | null,
 *   nameGuessed?: boolean, rbId?: string | null, set?: string | null, condition?: string | null }} Item
 * @typedef {import('../../frontend-types/contract').WantedXmlResult & { items: Item[],
 *   aborted?: boolean, colorPending?: number, foreignTypes?: Record<string, number>,
 *   corrections?: { rejected?: unknown[] },
 *   rebrickable?: { asked: number, found: number, aborted?: 'quota' | 'no_key' | 'failure' } | null,
 *   levels?: Record<string, number>, defaultCondition?: string | null }} Report
 */

/** @param {Item} p a report row */
function outcomeTexts(p) {
  // The outcome in words, not just a color. In the preview "will be created", after import "created":
  // otherwise every row would still read in future tense after writing.
  const future = !!xmlState.report?.preview;
  const outcome = esc(
    tRaw(p.outcome === 'created' && !future ? 'wanted.out_created_done' : `wanted.out_${p.outcome}`) || p.outcome,
  );
  // The reason in the viewer's language. `reason` from the server is a German sentence — right for the log,
  // wrong in an English table (seen exactly that way on the running server). If the code is missing (for
  // outcome 'error' the exception message is there instead), the sentence stays as is.
  const reason = p.reasonCode
    ? t(`wanted.reason_${p.reasonCode}`, { blColor: p.blColor })
    : p.reason
      ? esc(p.reason)
      : '';
  return { outcome, reason };
}

/** @param {Item} p a report row */
function defaultConditionCell(p) {
  // The condition that gets created: from the file, else the account's default — with a note that it came
  // from there. Without the note, "Used" would read like a value from the file.
  const conditionValue =
    p.condition === 'N' || p.condition === 'U' ? p.condition : xmlState.report?.defaultCondition || null;
  const fromDefault = p.condition !== 'N' && p.condition !== 'U';
  return conditionValue
    ? html`<span class="cond-badge ${conditionValue === 'U' ? 'cond-used' : 'cond-new'}">${tRaw(conditionValue === 'U' ? 'common.condition_used' : 'common.condition_new')}</span>${fromDefault ? html`<div data-style="color:var(--mut);font-size:var(--fs-1)">${tRaw('wanted.cond_default')}</div>` : ''}`
    : '';
}

/** @param {Item} p a report row @param {number} i */
function correctionCells(p, i) {
  const correction = xmlState.corrections.get(i) || {};

  // The values from the file, pre-filled and editable. Here any deviation from the original value counts
  // as a correction — unlike the empty correction fields to the right, where empty means "left alone".
  // Every field names its column and item: a screen reader would otherwise hear "spinner 1" with no tie to
  // the row.
  const id = p.blId;
  const field = (
    /** @type {string} */ name,
    /** @type {unknown} */ value,
    extra = '',
    width = 72,
    key = 'wanted.field_quantity',
  ) =>
    html`<input data-change="wantedCorrectionValue" data-field="${name}" data-i="${i}" aria-label="${tRaw(key, { id })}"
       value="${value}" ${rawHtml(extra)}
       data-width-px="${width}"
       data-style="font-size:var(--fs-1);padding:2px 4px;border:1px solid var(--field-border);border-radius:5px;text-align:right" />`;
  const quantityCell = field('quantity', correction.quantity ?? p.quantity, 'type="number" min="1" step="1"');
  // The price per unit. Empty means "none" — then import fetches the market price, like MAXPRICE=-1 in
  // the file.
  const priceValue = correction.purchase_price !== undefined ? (correction.purchase_price ?? '') : (p.maxPrice ?? '');
  const priceCell = field(
    'purchase-price',
    priceValue,
    `type="number" min="0" step="0.0001" placeholder="${esc(tRaw('wanted.price_ph'))}"`,
    96,
    'wanted.field_price',
  );
  // The condition as a choice with THREE options: the empty value isn't a gap, it's "the account's
  // default" — the same statement as CONDITION=X.
  const conditionNow = correction.condition !== undefined ? (correction.condition ?? '') : (p.condition ?? '');
  const option = (/** @type {string} */ w, /** @type {string} */ text) =>
    html`<option value="${w}"${conditionNow === w ? ' selected' : ''}>${text}</option>`;
  const conditionSelect = html`<select data-change="wantedCorrectionValue" data-field="condition" data-i="${i}" aria-label="${tRaw('wanted.field_state', { id })}"
      data-style="font-size:var(--fs-1);padding:2px;border:1px solid var(--field-border);border-radius:5px">
      ${option('', tRaw('wanted.cond_default_opt'))}
      ${option('N', tRaw('common.condition_new'))}
      ${option('U', tRaw('common.condition_used'))}
    </select>`;
  return { quantityCell, priceCell, conditionSelect, conditionNow };
}

/** What a row shows. See the reasoning on ItemResult. */
/** @param {Item} p @param {number} i */
function row(p, i) {
  const image = p.image
    ? imageTag({ src: imgUrl(fullUrl(p.image), true), alt: '', class: 'image-40', ph: 'teil' })
    : html`<span class="image-ph image-40" aria-hidden="true">${placeholderContent('teil')}</span>`;
  const dot = p.colorHex
    ? html`<span data-style="display:inline-block;width:10px;height:10px;border-radius:50%;border:1px solid rgba(0,0,0,.15);margin-right:4px"
        data-color-hex="${escHex(p.colorHex, 'var(--s300)')}"></span>`
    : '';
  const { outcome, reason } = outcomeTexts(p);
  const conditionCell = defaultConditionCell(p);
  const { quantityCell, priceCell, conditionSelect, conditionNow } = correctionCells(p, i);
  const correction = xmlState.corrections.get(i) || {};
  const id = p.blId;

  return html`<tr${p.outcome === 'open' ? html` data-style="background:var(--s50)"` : ''}>
    <td>${image}</td>
    <td data-style="font-family:monospace;font-size:var(--fs-1)">${p.blId}${p.rbId && p.rbId !== p.blId ? html`<div data-style="color:var(--mut)">→ ${p.rbId}</div>` : ''}</td>
    <td data-style="font-size:var(--fs-2)">${p.name || ''}${p.nameGuessed ? html`<div data-style="color:var(--mut);font-size:var(--fs-1)">${tRaw('wanted.name_guessed')}</div>` : ''}</td>
    <td data-style="font-size:var(--fs-2);white-space:nowrap">${dot}${p.colorName || ''}${p.blColor !== null && !p.colorName ? html`<span data-style="color:var(--mut)">BL ${p.blColor}</span>` : ''}</td>
    <td data-style="text-align:right">${quantityCell}</td>
    <td data-style="font-size:var(--fs-1);white-space:nowrap">${conditionSelect}${conditionNow === '' && conditionCell ? html`<div data-style="margin-top:2px">${conditionCell}</div>` : ''}</td>
    <td data-style="text-align:right">${priceCell}</td>
    <td data-style="font-size:var(--fs-1)">${rawHtml(outcome)}${reason ? html`<div data-style="color:var(--mut);font-size:var(--fs-1)">${rawHtml(reason)}</div>` : ''}</td>
    <td><input type="text" value="${correction.rbId ?? ''}" placeholder="${tRaw('wanted.rb_id_ph')}" aria-label="${tRaw('wanted.field_rb', { id })}" data-style="width:8em;max-width:100%;font-size:var(--fs-1);padding:2px 4px;
      border:1px solid var(--field-border);border-radius:5px"
      data-change="wantedCorrectionNumber" data-i="${i}" /></td>
    <td><select data-change="wantedCorrectionColor" data-i="${i}" aria-label="${tRaw('wanted.field_color', { id })}"
      data-style="max-width:140px;font-size:var(--fs-1);padding:2px;border:1px solid var(--field-border);border-radius:5px">
      <option value="">${tRaw('wanted.keep')}</option></select></td>
  </tr>`;
}

/** @param {Report} d */
export function drawTable(d) {
  const el = G('wanted-xml-table');
  if (!el) return;
  const items = d.items || [];
  if (!items.length) {
    el.replaceChildren();
    return;
  }
  setHtml(
    el,
    html`<table class="dt" aria-label="${tRaw('wanted.preview_title')}" data-style="font-size:var(--fs-2)"><thead><tr>
      <th>${tRaw('col.image_th')}</th>
      <th>BrickLink</th>
      <th>${tRaw('col.name')}</th>
      <th>${tRaw('col.color')}</th>
      <th>${tRaw('detail.qty')}</th>
      <th>${tRaw('common.condition')}</th>
      <th>${tRaw('detail.purchase_price')}</th>
      <th>${tRaw('wanted.col_outcome')}</th>
      <th>${tRaw('wanted.col_rb_id')}</th>
      <th>${tRaw('wanted.col_set_color')}</th>
    </tr></thead><tbody>${joinHtml(items.map(row))}</tbody></table>`,
  );
  background(fillColorChoices(), 'wanted-xml-table:fillColorChoices');
}

/**
 * Fill the color dropdowns — AFTER drawing.
 *
 * /v2/parts/brick-colors goes over the network the first time; the table shouldn't wait for it. Until
 * then every dropdown shows "unchanged", and that is exactly the right default.
 */
async function fillColorChoices() {
  const colors = await loadBrickColors();
  if (!colors?.length) return;
  const opts = colors
    .map(c => html`<option value="${c.id}" data-hex="${rawHex(c.hex)}">${colorName(c.name)}</option>`)
    .join('');
  for (const sel of /** @type {NodeListOf<HTMLSelectElement>} */ (
    G('wanted-xml-table').querySelectorAll('select[data-change="wantedCorrectionColor"]')
  )) {
    const i = Number(sel.dataset.i);
    const chosen = xmlState.corrections.get(i)?.rbColor;
    setHtml(sel, html`<option value="">${tRaw('wanted.keep')}</option>${rawHtml(opts)}`);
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
  if (value === '') delete k.rbId;
  else k.rbId = value;
  setCorrection(i, k);
}

/** @this {unknown} */
function wantedCorrectionColor() {
  const el = this instanceof HTMLInputElement || this instanceof HTMLSelectElement ? this : null;
  if (!el) return;
  const i = Number(el.dataset.i);
  const k = { ...xmlState.corrections.get(i) };
  if (el.value === '') delete k.rbColor;
  else k.rbColor = parseInt(el.value, 10);
  setCorrection(i, k);
}

/**
 * Per editable field: the value into the correction, or the text to put back into the field. Nothing
 * unusable is sent: the server would reject the whole correction, and the color next to it would be lost
 * too. @type {Record<string, (k: Record<string, unknown>, p: Item, raw: string) => string | undefined>}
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
    const old = p.maxPrice ?? null;
    // 0 means "none", like MAXPRICE=-1 in the file.
    const z = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(z) || z < 0) return String(k.purchase_price ?? old ?? '');
    const w = z > 0 ? z : null;
    if (w === old) delete k.purchase_price;
    else k.purchase_price = w;
    return undefined;
  },
};

/**
 * A pre-filled preview field (quantity, condition, purchase price). Its own handler, because it compares
 * against the report instead of checking for empty: typing back the original value takes the correction
 * back.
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
  const button = G('wanted-xml-write');
  if (button) {
    // The count on the button, so it's visible that corrections travel with it — otherwise it stays a
    // promise you can only check afterwards.
    button.textContent = xmlState.corrections.size
      ? `${tRaw('settings.wanted_write')} (${xmlState.corrections.size})`
      : tRaw('settings.wanted_write');
  }
}

registerActions({ wantedCorrectionColor, wantedCorrectionValue, wantedCorrectionNumber });

/** The open file, the corrections (index → { rbId?, rbColor? }) and the last report. The file stays
 * in memory until the import: the second step sends it again with the corrections, so the server
 * never has to keep someone else's file until they confirm. */
export const xmlState = {
  /** @type {File | null} */
  file: null,
  /** @type {Map<number, Record<string, string | number | null>>} */
  corrections: new Map(),
  /** @type {Report | null} */
  report: null,
};
