/** Reading an uploaded voucher PDF: every page costs its own document, so too many pages are rejected first.
 * Runs in the PDF process (pdfProcess.ts), never in the web process. */
import { PDFDocument as PdfLibDocument } from '@cantoo/pdf-lib';
import { valuesFromPdf, PdfTooLarge, type ParsedVoucher } from './pdfParsing';
import { decodePageContents, withPdfBudget } from './pdfLimits';
import { readPageByPage } from './pdfExport';
import { reportAndDeliver } from '../infra/error';

/** A LEGO bundle PDF has one page per voucher; 200 is far more than anyone buys at once. */
export const MAX_PAGES = 200;

export type PdfReadResult =
  | { kind: 'too_many_pages'; pages: number }
  | { kind: 'too_large' }
  | { kind: 'unreadable' }
  | { kind: 'read'; pages: number; batch: ParsedVoucher[]; single: ParsedVoucher | 'error' };

export function readUploadedPdf(data: Buffer): Promise<PdfReadResult> {
  return withPdfBudget(() => readPdf(data)).catch((e: unknown) => {
    if (e instanceof PdfTooLarge) return { kind: 'too_large' };
    throw e;
  });
}

async function readPdf(data: Buffer): Promise<PdfReadResult> {
  let pages = 1;
  try {
    const doc = await PdfLibDocument.load(data, { updateMetadata: false });
    pages = doc.getPageCount();
    // Whatever the export decodes later is measured now, filter chains included.
    if (pages <= MAX_PAGES) decodePageContents(doc);
  } catch (e) {
    if (e instanceof PdfTooLarge) throw e;
    // What pdf-lib cannot load, valuesFromPdf still reads as text.
  }
  if (pages > MAX_PAGES) return { kind: 'too_many_pages', pages };
  // Outside pagesOrNone, which would turn a bomb into "nothing found".
  const single = await valuesFromPdf(data).catch(passTooLarge<'error'>('error'));
  // A PDF that cannot be split is a single voucher: the empty list means "not splittable".
  const batch = await readPageByPage(data).catch(passTooLarge<ParsedVoucher[]>([]));
  return { kind: 'read', pages, batch, single };
}

function passTooLarge<T>(fallback: T) {
  const report = reportAndDeliver('voucher:read', fallback);
  return (e: unknown): T => {
    if (e instanceof PdfTooLarge) throw e;
    return report(e);
  };
}
