// Writes wanted lists, the reverse direction of wanted-xml.js. A separate, DOM-free file so a test can
// read it in — build-list.js already touches the document when it loads.

/** BrickLink help 207: at most 204800 bytes per upload. */
import { esc } from '../core/escaping.js';

/** @internal the test sizes its pieces against it */
export const BL_UPLOAD_MAX_BYTES = 204800;

/**
 * An `<ITEM>` block.
 *
 * @param {{type:string, part:string, color:number|null, qty:number,
 *          condition?:string}} p
 */
function item(p) {
  const lines = [`<ITEMTYPE>${esc(p.type)}</ITEMTYPE>`, `<ITEMID>${esc(p.part)}</ITEMID>`];
  // COLOR only with a BrickLink number: 0 is "(Not Applicable)" at BrickLink but BLACK at Rebrickable.
  if (p.color !== null && p.color !== undefined) lines.push(`<COLOR>${Number(p.color)}</COLOR>`);
  lines.push(`<MINQTY>${Math.max(1, Math.round(p.qty))}</MINQTY>`);
  // CONDITION only when it says something. X is BrickLink's default ("doesn't matter"), and writing it
  // out is the same as leaving it off — just longer.
  if (p.condition === 'N' || p.condition === 'U') lines.push(`<CONDITION>${esc(p.condition)}</CONDITION>`);
  return `<ITEM>\n${lines.map(line => '  ' + line).join('\n')}\n</ITEM>`;
}

/** A list as BrickLink XML — as ONE piece, regardless of size.
 * @internal the app sends the pieces; the test reads the whole document
 * @param {Parameters<typeof item>[0][]} items */
export function buildWantedXml(items) {
  // NO XML declaration — see point 1 at the top of this file.
  return `<INVENTORY>\n${items.map(item).join('\n')}\n</INVENTORY>\n`;
}

/** Chunks measured in bytes (umlauts take more); an item too big alone still gets its own chunk. */
/** @param {Parameters<typeof item>[0][]} items */
export function buildWantedXmlPieces(items, limit = BL_UPLOAD_MAX_BYTES) {
  if (!items.length) return [buildWantedXml([])];
  const enc = new TextEncoder();
  const bytes = (/** @type {string} */ s) => enc.encode(s).length;
  const WRAPPER_BYTES = bytes('<INVENTORY>\n\n</INVENTORY>\n');
  const chunks = [];
  let current = [];
  let size = WRAPPER_BYTES;
  for (const p of items) {
    const b = bytes(item(p)) + 1; // +1 for the separating \n
    if (current.length && size + b > limit) {
      chunks.push(buildWantedXml(current));
      current = [];
      size = WRAPPER_BYTES;
    }
    current.push(p);
    size += b;
  }
  if (current.length) chunks.push(buildWantedXml(current));
  return chunks;
}
