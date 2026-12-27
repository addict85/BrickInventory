/** The amount is replaced IN the original, so the export looks like LEGO's own
 * card; if that cannot be done safely, the original stays unchanged. */
import {
  PDFDocument as PdfLibDocument,
  PDFDict,
  PDFName,
  type PDFRawStream,
  StandardFonts,
  rgb,
} from '@cantoo/pdf-lib';
import { valuesFromPdf, pdfText, textOperators, type ParsedVoucher } from './pdfParsing';
import { decodedStream, pageStreams, withPdfBudget } from './pdfLimits';
import { errorMessage } from '../infra/error';
import { fillTemplate } from './templatePdf';

/** Only here does a literal ASCII string print what it says. Without /Encoding it
 * is a standard font with StandardEncoding — the same holds there. */
const SAFE_ENCODINGS = new Set(['WinAnsiEncoding', 'MacRomanEncoding', 'StandardEncoding', 'PDFDocEncoding']);

function asLiteral(text: string): string {
  return '(' + text.replace(/([()\\])/g, '\\$1') + ')';
}

/** Unknown means NO: a font that cannot be checked is left untouched. */
function fontIsSafe(doc: PdfLibDocument, resources: PDFDict | undefined, name: string): boolean {
  if (!resources) return false;
  const fonts = resources.lookupMaybe(PDFName.of('Font'), PDFDict);
  if (!fonts) return false;
  const entry = fonts.get(PDFName.of(name));
  if (entry === undefined) return false;
  const font = doc.context.lookupMaybe(entry, PDFDict);
  if (!font) return false;

  const subtype = font.get(PDFName.of('Subtype'));
  // Type0 (CID) carries glyph numbers; a literal ASCII string has nothing to do with that.
  if (subtype !== undefined && String(subtype) === '/Type0') return false;

  const enc = font.get(PDFName.of('Encoding'));
  if (enc === undefined) return true; // standard font
  const raw = String(enc);
  if (!raw.startsWith('/')) return false; // dictionary with /Differences
  return SAFE_ENCODINGS.has(raw.slice(1));
}

/** The ACTIVE font is the last `/Name <size> Tf` before the operator; unknown means: leave it alone.
 * The returned lookup expects ascending positions. */
function activeFonts(content: string): (at: number) => string | undefined {
  const tfs = [...content.matchAll(/\bTf\b/g)].map(m => m.index ?? 0);
  const names = new Map<number, string>();
  for (const m of content.matchAll(/\/([^\s/<>\][(){}]+)\s+[\d.+-]+\s+Tf/g))
    names.set((m.index ?? 0) + m[0].length - 2, m[1] ?? '');
  let n = 0;
  return at => {
    while (n < tfs.length && (tfs[n] ?? 0) < at) n++;
    return n > 0 ? names.get(tfs[n - 1] ?? -1) : undefined;
  };
}

/** Kerning of a TJ field is lost; the amount is still there in full. */
function replaceInStream(
  content: string,
  search: string,
  replace: string,
  safe: (font: string) => boolean,
): { out: string; hits: number; rejected: number } {
  let hits = 0,
    rejected = 0;
  const fontAt = activeFonts(content);
  let out = '',
    sofar = 0;
  for (const t of textOperators(content)) {
    if (!t.text.includes(search)) continue;
    const font = fontAt(t.from);
    if (font === undefined || !safe(font)) {
      rejected++;
      continue;
    }

    hits++;
    // TJ becomes Tj: a single argument is no longer an array.
    out +=
      content.slice(sofar, t.from) +
      asLiteral(t.text.split(search).join(replace)) +
      ' ' +
      (t.op === 'TJ' ? 'Tj' : t.op);
    sofar = t.to;
  }
  out += content.slice(sofar);
  return { out, hits, rejected };
}

interface ReplaceResult {
  /** null if it could not be replaced safely. */
  data: Buffer | null;
  hits: number;
  /** Carried the amount, but with an unsafe font. */
  rejected: number;
  reason: string | null;
}

function replaceInPages(doc: PdfLibDocument, written: string, newWritten: string) {
  let hits = 0,
    rejected = 0;
  for (const page of doc.getPages()) {
    const resources = page.node.Resources();
    const safe = (name: string) => fontIsSafe(doc, resources, name);
    for (const stream of pageStreams(doc, page)) {
      const r = replaceInRawStream(doc, stream, safe, [written, newWritten]);
      hits += r.hits;
      rejected += r.rejected;
    }
  }
  return { hits, rejected };
}

function replaceInRawStream(
  doc: PdfLibDocument,
  stream: PDFRawStream,
  safe: (font: string) => boolean,
  [written, newWritten]: [string, string],
): { hits: number; rejected: number } {
  const raw = decodedStream(stream);
  // Nothing to replace in a stream that cannot be read; the check after saving reports it.
  if (!raw) return { hits: 0, rejected: 0 };
  const r = replaceInStream(raw.toString('latin1'), written, newWritten, safe);
  if (!r.hits) return r;
  stream.contents = Buffer.from(r.out, 'latin1');
  stream.dict.set(PDFName.of('Length'), doc.context.obj(stream.contents.length));
  // The stream now sits UNCOMPRESSED; with /Filter, every reader would try to unpack plain text.
  stream.dict.delete(PDFName.of('Filter'));
  stream.dict.delete(PDFName.of('DecodeParms'));
  return r;
}

/** @internal only tests read it */
export async function replaceAmount(data: Buffer, newAmount: number): Promise<ReplaceResult> {
  const before = await valuesFromPdf(data);
  if (before.amount === null) {
    return { data: null, hits: 0, rejected: 0, reason: 'No amount found in the PDF' };
  }
  // Nothing to do is success: the original already matches.
  if (Math.abs(before.amount - newAmount) < 0.005) {
    return { data, hits: 0, rejected: 0, reason: null };
  }

  // Looking for how the amount is WRITTEN ("1'234.50", "1.234,50"),
  // because that is what is in the stream.
  const text = await pdfText(data);
  const written =
    text.match(/[\d'’.,]{1,30}(?=\s{0,9}(?:CHF|EUR|USD|GBP|SEK|NOK|AUD|CAD|DKK)\b)/i)?.[0] ?? String(before.amount);
  const newWritten = newAmount
    .toLocaleString('de-CH', {
      minimumFractionDigits: Number.isInteger(newAmount) ? 0 : 2,
      maximumFractionDigits: 2,
    })
    .replace(/’/g, "'");

  const doc = await PdfLibDocument.load(data);
  const { hits, rejected } = replaceInPages(doc, written, newWritten);
  if (!hits) {
    return {
      data: null,
      hits: 0,
      rejected,
      reason: rejected
        ? `The amount is in a font with its own encoding (${rejected}×) — ` +
          'a replaced string would print there as mangled characters'
        : `The notation "${written}" was not found in the content stream`,
    };
  }

  const result = Buffer.from(await doc.save());

  // Verify afterwards: only what the reader finds counts as replaced.
  const after = await valuesFromPdf(result);
  if (after.amount === null || Math.abs(after.amount - newAmount) >= 0.005) {
    return {
      data: null,
      hits,
      rejected,
      reason: `After replacing, the amount reads as ${after.amount} ` + `instead of ${newAmount}`,
    };
  }
  if (after.number !== before.number || after.pin !== before.pin) {
    return { data: null, hits, rejected, reason: 'Number or PIN changed while replacing' };
  }
  return { data: result, hits, rejected, reason: null };
}

/** So an exported PDF explains itself on import, instead of being guessed at. */
const MARK_HEADER = 'BIM-GUTSCHEIN v1';

/** Semicolon as the separator, because notes have commas.
 * NOTE: the field labels (nummer=/pin=/amount=/waehrung=) are a persisted export
 * format read back by readMark() — they must not change. */
function markText(w: { number: string; pin: string | null; amount: number; currency: string }): string {
  return (
    `${MARK_HEADER} nummer=${w.number}; pin=${w.pin ?? ''}; ` + `betrag=${w.amount.toFixed(2)}; waehrung=${w.currency}`
  );
}

function readMark(line: string): ParsedVoucher | null {
  if (!line.includes(MARK_HEADER)) return null;
  const field = (name: string) => line.match(new RegExp(`${name}=([^;]*)`))?.[1]?.trim() ?? '';
  const number = field('nummer');
  if (!number) return null;
  const amount = parseFloat(field('betrag'));
  return {
    number,
    pin: field('pin') || null,
    amount: Number.isFinite(amount) ? amount : null,
    currency: field('waehrung') || null,
  };
}

export interface ExportVoucher {
  id: number;
  number: string;
  pin: string | null;
  amount: number;
  currency: string;
  /** null for a purely manual entry. */
  pdf: Buffer | null;
}

// Four kinds, so "already matched" shows up as success, not as a warning.
export interface ExportResult {
  id: number;
  number: string;
  /** 'unveraendert': it should have been replaced and was NOT (with a reason);
   * 'stimmte_schon' is neither an intervention nor an error. */
  kind: 'ersetzt' | 'stimmte_schon' | 'unveraendert' | 'erzeugt';
  reason: string | null;
}

/** A manually entered voucher has no original: it is drawn into LEGO's card layout. */
const buildPage = (g: ExportVoucher): Promise<Buffer> => fillTemplate(g);

/** Originals of one export together, unpacked in memory at the same time; beyond it a card is drawn. */
export const EXPORT_MAX_BYTES = 40 * 1024 * 1024;

/** The voucher's own document and what became of it. Not replaced: the original with the reason. Unreadable
 * (kept with typed values) or too large: drawn anew, so one bad file never costs the other vouchers. */
async function documentOf(
  g: ExportVoucher,
): Promise<{ doc: PdfLibDocument; kind: ExportResult['kind']; reason: string | null }> {
  if (!g.pdf) return { doc: await PdfLibDocument.load(await buildPage(g)), kind: 'erzeugt', reason: null };
  try {
    return await withPdfBudget(() => documentFromOriginal(g, g.pdf!));
  } catch (e) {
    return {
      doc: await PdfLibDocument.load(await buildPage(g)),
      kind: 'unveraendert',
      reason: `The original could not be read (${errorMessage(e)}); the card was drawn anew`,
    };
  }
}

async function documentFromOriginal(g: ExportVoucher, pdf: Buffer) {
  const r = await replaceAmount(pdf, g.amount);
  // No hit does NOT mean "failed" here: the amount was already correct.
  const kind: ExportResult['kind'] = !r.data ? 'unveraendert' : r.hits ? 'ersetzt' : 'stimmte_schon';
  const doc = await PdfLibDocument.load(r.data ?? pdf);
  if (!doc.getPageCount()) throw new Error('no pages');
  return { doc, kind, reason: r.data ? null : r.reason };
}

/** A voucher that was not replaced is still included, with a reason in the result:
 * an explanation, not an abort. */
export async function combineVouchers(vouchers: ExportVoucher[]): Promise<{ pdf: Buffer; results: ExportResult[] }> {
  const target = await PdfLibDocument.create();
  const mark = await target.embedFont(StandardFonts.Helvetica);
  const findings: ExportResult[] = [];

  for (const g of vouchers) {
    const { doc, kind, reason } = await documentOf(g);
    findings.push({ id: g.id, number: g.number, kind, reason });
    const copies = await target.copyPages(doc, doc.getPageIndices());
    copies.forEach((s, i) => {
      target.addPage(s);
      // The mark only on the FIRST page of a voucher.
      if (i === 0) {
        s.drawText(markText({ number: g.number, pin: g.pin, amount: g.amount, currency: g.currency }), {
          x: 28,
          y: 18,
          size: 6,
          font: mark,
          color: rgb(0.45, 0.45, 0.45),
        });
      }
    });
  }

  return { pdf: Buffer.from(await target.save()), results: findings };
}

/** Marks first, because they are a direct read; guessing only as a fallback. */
export async function readPageByPage(data: Buffer): Promise<ParsedVoucher[]> {
  const found: ParsedVoucher[] = [];
  const seen = new Set<string>();

  for (const line of (await pdfText(data)).split('\n')) {
    const w = readMark(line);
    if (w?.number && !seen.has(w.number)) {
      seen.add(w.number);
      found.push(w);
    }
  }
  if (found.length) return found;

  const doc = await PdfLibDocument.load(data);
  for (const i of doc.getPageIndices()) {
    const single = await PdfLibDocument.create();
    const [page] = await single.copyPages(doc, [i]);
    single.addPage(page);
    const w = await valuesFromPdf(Buffer.from(await single.save()));
    if (w.number && !seen.has(w.number)) {
      seen.add(w.number);
      found.push(w);
    }
  }
  return found;
}
