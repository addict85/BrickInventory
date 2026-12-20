import path from 'node:path';
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import PDFDocument from 'pdfkit';
import { IMAGES_DIR, resolveWebPath } from '../../infra/appPaths';
import { reportError } from '../../infra/error';
import type { Payload } from '../../jobQueue';
import type { Language } from '../../infra/errorTexts';
import { PDF_DE } from '../../i18n/pdfDe';
import { PDF_EN } from '../../i18n/pdfEn';
import { PDF_FR } from '../../i18n/pdfFr';
import { PDF_IT } from '../../i18n/pdfIt';

/** In a worker_thread: pdfkit draws synchronously and with thousands of rows would stall
 * the event loop, which in the ROLE=both process also answers requests. */

export type PdfPart = Payload<'pdf'>['parts'][number];
type PdfSet = Payload<'pdf'>['sets'][number];
type Texts = typeof PDF_DE;

/** The PDF's texts; a job queued before the language field draws German, as it did then. */
const PDF_TEXTS: Record<Language, Texts> = { de: PDF_DE, en: PDF_EN, fr: PDF_FR, it: PDF_IT };
export const pdfTexts = (language: Language | undefined): Texts => PDF_TEXTS[language ?? 'de'] ?? PDF_DE;

/** Only inside the image folder: the list comes from the client, an `image_local`
 * like `/images/../../…` would otherwise read foreign files into the PDF. */
function pdfImagePath(p: PdfPart): string | null {
  let src = p.image_local || p.image_url || '';
  const m = src.match(/\/api\/v2\/img-proxy\?url=(.+)/);
  if (m) {
    try {
      src = decodeURIComponent(m[1] ?? '');
    } catch {
      return null;
    }
  }
  const raw = resolveWebPath(src);
  if (!raw) return null;
  const full = path.resolve(raw);
  return full.startsWith(path.resolve(IMAGES_DIR) + path.sep) ? full : null;
}

/** If an image is missing, the row stands without an image — the PDF is created anyway. */
const withoutImage = (): null => null;

/** One row per BrickLink number and color, grouped by color and sorted by number. */
function afterColor(parts: PdfPart[]) {
  const deduped = new Map<string, PdfPart & { quantity: number }>();
  for (const p of parts) {
    const blNum = p.bl_part_number || p.part_number;
    const key = `${blNum}|${p.color_id || p.color_name || 0}`;
    const previous = deduped.get(key);
    if (previous) previous.quantity += Number(p.quantity) || 0;
    else deduped.set(key, { ...p, part_number: blNum, quantity: Number(p.quantity) || 0 });
  }

  const colorOrder: string[] = [],
    byColor = new Map<string, (PdfPart & { quantity: number })[]>();
  for (const p of deduped.values()) {
    const name = p.color_name ?? '';
    if (!byColor.has(name)) {
      byColor.set(name, []);
      colorOrder.push(name);
    }
    byColor.get(name)!.push(p);
  }
  colorOrder.sort((a, b) => a.localeCompare(b, 'de'));
  for (const list of byColor.values()) {
    list.sort((a, b) =>
      (a.bl_part_number || a.part_number || '').localeCompare(b.bl_part_number || b.part_number || '', undefined, {
        numeric: true,
      }),
    );
  }
  return { colorOrder, byColor };
}

type Doc = InstanceType<typeof PDFDocument>;
type Row = PdfPart & { quantity: number };
const PAGE_H = 841.89,
  PAGE_W = 595.28;
const COL = { num: 40, name: 200 };
const START_X = 40;

/** As a stream, not as a buffer: a large collection results in many megabytes.
 * Only the finished file gets its name. */
async function buildPdf(sets: PdfSet[], parts: PdfPart[], target: string, language?: Language): Promise<void> {
  const T = pdfTexts(language);
  const doc = new PDFDocument({ margin: 40, size: 'A4' });
  const part = `${target}.teil`;
  const file = fs.createWriteStream(part);
  doc.pipe(file);
  const pdfDone = new Promise((resolve, reject) => {
    file.on('finish', resolve);
    file.on('error', reject);
    doc.on('error', reject);
  });

  const pages = pagesLead(doc, T);
  drawHeader(doc, sets, parts, T);

  const { colorOrder, byColor } = afterColor(parts);
  // Preload and release per color group: only one group is held in memory.
  const images = new Map<string, Buffer | null>();
  for (const colorName of colorOrder) {
    const colorParts = byColor.get(colorName) ?? [];
    await loadImages(colorParts, images);
    drawColorGroup(doc, T, colorName, colorParts, images, pages.newPage);
  }

  pages.footer();
  doc.end();
  await pdfDone;
  await fsp.rename(part, target);
}

/** Page number at the bottom center; the margin is lifted briefly for it, otherwise pdfkit wraps. */
function pagesLead(doc: Doc, T: Texts) {
  let page = 1;
  const footer = () => {
    const savedY = doc.y,
      savedX = doc.x,
      savedSize = (doc as unknown as { _fontSize: number })._fontSize;
    const origMargins = doc.page.margins;
    doc.page.margins = { top: 40, left: 40, bottom: 0, right: 40 };
    doc
      .fontSize(8)
      .fillColor('#94a3b8')
      .text(T.page(page), 0, PAGE_H - 28, { width: PAGE_W, align: 'center', lineBreak: false });
    doc.page.margins = origMargins;
    doc.y = savedY;
    doc.x = savedX;
    doc.fontSize(savedSize).fillColor('#1e293b');
  };
  const newPage = () => {
    footer();
    page++;
    doc.addPage();
    doc.y = 40;
  };
  return { footer, newPage };
}

function drawHeader(doc: Doc, sets: PdfSet[], parts: PdfPart[], T: Texts) {
  doc.fontSize(18).font('Helvetica-Bold').text(T.title, { align: 'left' });
  doc
    .fontSize(10)
    .font('Helvetica')
    .fillColor('#64748b')
    .text(T.sets(sets.map(s => s.set_number).join(', ')), { align: 'left' });
  doc.moveDown(0.5);
  const totalQty = parts.reduce((s, p) => s + (parseInt(String(p.quantity), 10) || 0), 0);
  doc
    .fontSize(9)
    .fillColor('#64748b')
    .text(T.summary(parts.length, totalQty.toLocaleString(T.locale)));
  doc.moveDown(1);
}

async function loadImages(group: PdfPart[], images: Map<string, Buffer | null>) {
  images.clear();
  const paths = [...new Set(group.map(pdfImagePath).filter((fp): fp is string => !!fp))];
  for (let i = 0; i < paths.length; i += 32) {
    const piece = paths.slice(i, i + 32);
    const bufs = await Promise.all(piece.map(fp => fsp.readFile(fp).catch(withoutImage)));
    piece.forEach((fp, j) => {
      images.set(fp, bufs[j] ?? null);
    });
  }
}

function drawColorGroup(
  doc: Doc,
  T: Texts,
  colorName: string,
  colorParts: Row[],
  images: Map<string, Buffer | null>,
  newPage: () => void,
) {
  if (doc.y > 700) newPage();

  const hexColor = colorParts[0]?.color_hex ? '#' + colorParts[0].color_hex : '#94a3b8';
  const dotX = 40,
    dotY = doc.y + 3;
  doc
    .circle(dotX + 5, dotY + 5, 5)
    .fill(hexColor)
    .fillColor('#1e293b');
  doc
    .fontSize(10)
    .font('Helvetica-Bold')
    .fillColor('#1e293b')
    .text(colorName || T.noColor, dotX + 14, dotY, { continued: false });
  doc.moveDown(0.2);

  doc.fontSize(8).font('Helvetica-Bold').fillColor('#64748b');
  doc.text(T.number, START_X, doc.y, { width: COL.num + 80, continued: false });
  const hy = doc.y - doc.currentLineHeight();
  doc.text(T.name, START_X + COL.num + 80, hy, { width: COL.name, continued: false });
  doc.text(T.quantity, START_X + COL.num + 80 + COL.name, hy, { width: 50, align: 'right', continued: false });
  doc.moveDown(0.1);
  doc.moveTo(START_X, doc.y).lineTo(555, doc.y).lineWidth(0.5).strokeColor('#e2e8f0').stroke();
  doc.moveDown(0.2);

  for (const p of colorParts) drawPart(doc, p, images, newPage);
  doc.moveDown(0.6);
}

function drawPart(doc: Doc, p: Row, images: Map<string, Buffer | null>, newPage: () => void) {
  const rowHeight = 36;
  if (doc.y > 730 - rowHeight) newPage();
  const rowY = doc.y;
  const fp = pdfImagePath(p);
  const imgBuf = fp ? images.get(fp) || null : null;
  let imgOffset = 0;
  if (imgBuf) {
    try {
      doc.image(imgBuf, START_X, rowY, { width: 30, height: 30, fit: [30, 30] });
      imgOffset = 36;
    } catch (e) {
      // Exception: an image pdfkit cannot read is dropped; the row stays.
      reportError(`pdf:part-image ${p.part_number}`, e);
    }
  }
  doc.fontSize(8).font('Helvetica').fillColor('#1e293b');
  doc.text(p.bl_part_number || p.part_number, START_X + imgOffset, rowY, { width: COL.num + 60 });
  doc.text(p.part_name ?? '', START_X + imgOffset + COL.num + 60, rowY, { width: COL.name - imgOffset });
  doc.font('Helvetica-Bold').text(String(p.quantity), START_X + imgOffset + COL.num + 60 + COL.name - imgOffset, rowY, {
    width: 50,
    align: 'right',
  });
  doc.y = rowY + rowHeight + 2;
}

/** One page per image file, fitted to landscape A4, written straight to `target`: neither the images nor
 * the PDF are held whole in memory. pdfkit writes each image into the stream when it is placed. */
async function buildImagePdf(pages: string[], target: string): Promise<void> {
  const doc = new PDFDocument({ autoFirstPage: false, margin: 0 });
  const out = fs.createWriteStream(target);
  const written = new Promise<void>((resolve, reject) => {
    out.once('finish', resolve);
    out.once('error', reject);
    doc.once('error', reject);
  });
  doc.pipe(out);
  let drawn = 0;
  for (const page of pages) {
    try {
      const image = await fsp.readFile(page);
      doc.addPage({ size: 'A4', layout: 'landscape', margin: 0 });
      doc.image(image, 0, 0, { fit: [doc.page.width, doc.page.height], align: 'center', valign: 'center' });
      drawn++;
    } catch (e) {
      reportError('instructions:image', e);
    }
  }
  doc.end();
  await written;
  if (!drawn) throw new Error('no readable instruction page');
}

type ThreadJob =
  | { kind: 'draw-pdf'; sets: PdfSet[]; parts: PdfPart[]; target: string; language: Language | undefined }
  | { kind: 'image-pdf'; pages: string[]; target: string };

const runJob = (job: ThreadJob): Promise<void> =>
  job.kind === 'draw-pdf'
    ? buildPdf(job.sets, job.parts, job.target, job.language)
    : buildImagePdf(job.pages, job.target);

/** From the TypeScript sources (tsx) there is no .js file for the thread; then drawing happens here. */
function inThread(job: ThreadJob): Promise<void> {
  if (__filename.endsWith('.ts')) return runJob(job);
  return new Promise((resolve, reject) => {
    const w = new Worker(__filename, { workerData: job });
    w.once('message', (m: { ok: boolean; error?: string }) => (m.ok ? resolve() : reject(new Error(m.error))));
    w.once('error', reject);
    w.once('exit', code => {
      if (code !== 0) reject(new Error(`PDF thread ended with ${code}`));
    });
  });
}

const drawPdfInThread = (sets: PdfSet[], parts: PdfPart[], target: string, language?: Language) =>
  inThread({ kind: 'draw-pdf', sets, parts, target, language });

/** Instruction pages scraped as images become one PDF, embedded off the main thread. */
const imagePdfInThread = (pages: string[], target: string) => inThread({ kind: 'image-pdf', pages, target });

const threadKind = (workerData as ThreadJob | undefined)?.kind;
if (!isMainThread && parentPort && (threadKind === 'draw-pdf' || threadKind === 'image-pdf')) {
  const port = parentPort;
  runJob(workerData as ThreadJob).then(
    () => port.postMessage({ ok: true }),
    (e: unknown) => port.postMessage({ ok: false, error: e instanceof Error ? e.message : String(e) }),
  );
}

export { buildPdf, drawPdfInThread, imagePdfInThread };
