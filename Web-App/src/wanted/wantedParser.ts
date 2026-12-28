/** Read BrickLink wanted XML: the file carries BL numbers; the mapping to
 * Rebrickable numbers is done by wantedResolution.ts. */

import { amountReader } from '../contract/csvValues';
import { DomainError } from '../infra/errorTexts';

export type WantedKind = 'part' | 'fig' | 'set';

// Only P, M and S have a place in the inventory; other kinds are counted and
// reported instead of silently discarded.
const KINDS: Record<string, WantedKind> = { P: 'part', M: 'fig', S: 'set' };

export interface WantedItem {
  kind: WantedKind;
  /** ITEMID — a BrickLink number, NOT a Rebrickable number. */
  blId: string;
  /** COLOR as a BrickLink color number; null for sets and colorless items. */
  blColor: number | null;
  /** MINQTY, at least 1. */
  quantity: number;
  /** CONDITION: N or U; X ("any") becomes null. */
  condition: 'N' | 'U' | null;
  /** MAXPRICE; -1 means "no maximum price" and becomes null. */
  maxPrice: number | null;
}

/** Two searches for fixed text instead of `<name>([\s\S]*?)</name>`: with an open tag the lazy
 * pattern restarts at every match position — quadratic. */
function between(text: string, name: string, from: number): { content: string; end: number } | null {
  const up = new RegExp(`<${name}>`, 'gi');
  up.lastIndex = from;
  const a = up.exec(text);
  if (!a) return null;
  const to = new RegExp(`</${name}>`, 'gi');
  to.lastIndex = up.lastIndex;
  const row = to.exec(text);
  if (!row) return null;
  return { content: text.slice(up.lastIndex, row.index), end: to.lastIndex };
}

const NAMED: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

/** One pass, so "&amp;lt;" stays "&lt;". Without a DTD only the five predefined and the numeric
 * entities exist; anything else, and a number that is no character, stays as written. */
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== '#') return Object.hasOwn(NAMED, name) ? NAMED[name]! : whole;
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    const character = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
    return character ? String.fromCodePoint(code) : whole;
  });
}

/** CDATA is literal text: decoded, its "&amp;" would become "&". indexOf instead of a lazy pattern,
 * for the same reason as in between(). */
function field(block: string, name: string): string | null {
  const m = between(block, name, 0);
  if (!m) return null;
  let text = '';
  let at = 0;
  for (let open = m.content.indexOf('<![CDATA['); open >= 0; open = m.content.indexOf('<![CDATA[', at)) {
    const close = m.content.indexOf(']]>', open + 9);
    if (close < 0) break;
    text += decodeEntities(m.content.slice(at, open)) + m.content.slice(open + 9, close);
    at = close + 3;
  }
  return (text + decodeEntities(m.content.slice(at))).trim();
}

export interface ReadResult {
  items: WantedItem[];
  foreignTypes: Record<string, number>;
  withoutNumber: number;
}

/** BrickLink writes a decimal point; "1,299.00" from an edited list must not become 1. -1 stands for "none". */
const readMaxPrice = amountReader([], { decimal: '.' });
function maxPriceOf(raw: string | null): number | null {
  try {
    return readMaxPrice(raw) || null;
  } catch (e) {
    if (e instanceof DomainError) return null;
    throw e;
  }
}

/** The values of one ITEM whose kind and number are known. */
function itemOf(block: string, kind: WantedItem['kind'], blId: string): WantedItem {
  const colorRaw = field(block, 'COLOR');
  const color = colorRaw === null ? null : parseInt(colorRaw, 10);
  const quantityRaw = parseInt(field(block, 'MINQTY') ?? '1', 10);
  const stateRaw = (field(block, 'CONDITION') ?? '').toUpperCase();
  const limit = maxPriceOf(field(block, 'MAXPRICE'));
  return {
    kind,
    blId,
    // At BrickLink color 0 is "(Not Applicable)", not a color.
    blColor: color !== null && Number.isFinite(color) && color > 0 ? color : null,
    quantity: Number.isFinite(quantityRaw) && quantityRaw > 0 ? quantityRaw : 1,
    // X means "any": null, so that the account's setting decides.
    condition: stateRaw === 'N' || stateRaw === 'U' ? stateRaw : null,
    // MAXPRICE is a search limit, not a purchase price — -1 means "none".
    maxPrice: limit,
  };
}

/** Does NOT throw for foreign kinds or missing fields: a list that is nine tenths
 * usable should arrive nine tenths complete; the rest is in the result. */
export function readWantedList(xml: string): ReadResult {
  const items: WantedItem[] = [];
  const foreignTypes: Record<string, number> = {};
  let withoutNumber = 0;

  for (let m = between(xml, 'ITEM', 0); m !== null; m = between(xml, 'ITEM', m.end)) {
    const block = m.content;
    const type = (field(block, 'ITEMTYPE') ?? '').toUpperCase();
    const kind = KINDS[type];
    const blId = field(block, 'ITEMID');
    if (!blId) withoutNumber++;
    else if (!kind) foreignTypes[type || '(ohne)'] = (foreignTypes[type || '(ohne)'] ?? 0) + 1;
    else items.push(itemOf(block, kind, blId));
  }

  return { items, foreignTypes, withoutNumber };
}
