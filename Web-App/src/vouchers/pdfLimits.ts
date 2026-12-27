/** How much a voucher PDF may unpack to while pdf-lib works on it. pdf-lib inflates object streams already in
 * load() and has no limit of its own. The limit sits in its decoder, not in a check before it: names can be
 * written in several ways and filters chained, so a second reader of the raw file would miss some of them. */
import {
  PDFArray,
  PDFContext,
  PDFRawStream,
  decodePDFRawStream,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
} from '@cantoo/pdf-lib';
import { PdfTooLarge, STREAM_MAX_BYTES, UNPACKED_MAX_BYTES } from './pdfParsing';
import { processWide } from '../infra/processWide';

/** Per document, in buffer space: a buffer doubles, and every reference in /Contents is decoded anew. */
const BUDGET_BYTES = 3 * UNPACKED_MAX_BYTES;

interface Decoder {
  buffer: Uint8Array;
  ensureBuffer(requested: number): Uint8Array;
}

const state = () => processWide('pdfBudget', () => ({ budget: null as { left: number } | null, limited: false }));

function take(bytes: number): void {
  const { budget } = state();
  if (!budget) return;
  budget.left -= bytes;
  if (budget.left < 0) throw new PdfTooLarge('too much unpacked content');
}

/** Every filter of pdf-lib grows its output through this one method of their common base class. */
function limitDecoders(): void {
  const s = state();
  if (s.limited) return;
  const sample = decodePDFRawStream(
    PDFRawStream.of(PDFContext.create().obj({ Filter: 'ASCIIHexDecode' }), new Uint8Array()),
  );
  const base = Object.getPrototypeOf(Object.getPrototypeOf(sample)) as Decoder;
  if (!Object.hasOwn(base, 'ensureBuffer')) throw new Error('pdf-lib: decoder without ensureBuffer, no limit possible');
  const grow = base.ensureBuffer;
  base.ensureBuffer = function (this: Decoder, requested: number) {
    const before = this.buffer.byteLength;
    if (requested <= before) return this.buffer;
    if (requested > STREAM_MAX_BYTES) {
      take(BUDGET_BYTES);
      throw new PdfTooLarge(`a stream unpacks to more than ${STREAM_MAX_BYTES} bytes`);
    }
    const grown = grow.call(this, requested);
    take(grown.byteLength - before);
    return grown;
  };
  s.limited = true;
}
limitDecoders();

/** One document's work under one budget. Documents run one after the other in the PDF process. pdf-lib turns
 * some errors of a broken object into a placeholder, so a spent budget is checked again at the end. */
export async function withPdfBudget<T>(work: () => Promise<T>): Promise<T> {
  const s = state();
  const outer = s.budget;
  const budget = { left: BUDGET_BYTES };
  s.budget = budget;
  try {
    const result = await work();
    if (budget.left <= 0) throw new PdfTooLarge('too much unpacked content');
    return result;
  } finally {
    s.budget = outer;
  }
}

export function pageStreams(doc: PDFDocument, page: PDFPage): PDFRawStream[] {
  const c = page.node.Contents();
  if (c === undefined) return [];
  const list: unknown[] = c instanceof PDFArray ? c.asArray().map((r: PDFObject) => doc.context.lookup(r)) : [c];
  return list.filter((s): s is PDFRawStream => s instanceof PDFRawStream);
}

/** @returns null for what pdf-lib cannot unpack (a scan, a broken stream); too much content is thrown */
export function decodedStream(stream: PDFRawStream): Buffer | null {
  try {
    const raw = decodePDFRawStream(stream).decode();
    take(raw.length); // an unfiltered stream passes no decoder
    return Buffer.from(raw);
  } catch (e) {
    if (e instanceof PdfTooLarge) throw e;
    return null;
  }
}

export function decodePageContents(doc: PDFDocument): void {
  for (const page of doc.getPages()) for (const stream of pageStreams(doc, page)) decodedStream(stream);
}
