import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import PDFDocument from 'pdfkit';
import { INSTRUCTIONS_DIR } from '../infra/appPaths';
import { setTimeout as sleep } from 'node:timers/promises';
import { reportError, logAndContinue } from '../infra/error';
import { withVersion, withoutVersion } from '../contract/setNumber';
import { pathSegment } from '../infra/foreignAddresses';
import { attempts } from '../infra/result';
import type { InstructionsContext } from './context';
import { log } from '../infra/log';

const PDF_START = Buffer.from('%PDF-');

/** Several sources, because none alone lists all sets; from image pages a PDF
 * if need be. */

/** So that the queue's tick only waits after real fetches; per set of services. */
const fetchState = (k: InstructionsContext) => k.compartments.slot('instructions:fetch', () => ({ external: false }));
export function lastFetchWasExternal(k: InstructionsContext): boolean {
  return fetchState(k).external;
}

// Count, read, delete in one place instead of scattered.

export async function instructionCount(k: InstructionsContext, setNumber: string): Promise<number> {
  const r = await k.instructions.countInstructions(withVersion(setNumber));
  return Number(r?.c) || 0;
}

export async function instructionsToSet(k: InstructionsContext, setNumber: string) {
  return k.instructions.instructionsForSet(withVersion(setNumber));
}

/** First the automatically imported ones, then the self-uploaded ones. */
export function mergeInstructions<A extends object, B extends object>(shared: A[], own: B[]) {
  return [...shared.map(i => ({ ...i, is_manual: false })), ...own.map(i => ({ ...i, is_manual: true }))];
}

/** Once per set and day for everyone: reloading deletes for everyone and costs
 * quota. In ONE statement so that two requests do not both get through. */
export async function instructionNewLoadAllowed(k: InstructionsContext, setNumber: string): Promise<boolean> {
  return k.throttle.oncePerDay(`anleitung-neu|${withVersion(setNumber)}`);
}

export async function deleteInstructions(k: InstructionsContext, setNumber: string) {
  return k.instructions.deleteInstructionsForSet(withVersion(setNumber));
}

// One find for creating and searching.
async function brickinstructionsFund(k: InstructionsContext, n: string) {
  const baseNum = pathSegment(withoutVersion(n));
  const folder = String(Math.floor(parseInt(baseNum, 10) / 1000) * 1000).padStart(5, '0');
  const baseUrl = `https://lego.brickinstructions.com/instructions/${folder}/${baseNum}`;
  const pageUrl = `https://lego.brickinstructions.com/lego_instructions/set/${baseNum}/`;
  const hdrs = { 'User-Agent': 'Mozilla/5.0 (compatible; BrickManager/3.0)', Referer: pageUrl };
  const probe = await k.externalSources.sources.instructionImage(`${baseUrl}/001.jpg`, hdrs, 3000);
  if (probe.status !== 200 || !probe.buffer || probe.buffer.length <= 500) return null;
  return { baseUrl, pageUrl, hdrs, firstImage: probe.buffer };
}

export async function scrapeInstructionsFromFallback(k: InstructionsContext, setNumber: string) {
  const n = withVersion(setNumber);
  const existing = await instructionCount(k, n);
  if (existing > 0) return existing;
  const biAlreadyTried = await k.instructions.hasBrickinstructions(n);
  if (biAlreadyTried) return 0;
  try {
    const fund = await brickinstructionsFund(k, n);
    if (fund) {
      const { baseUrl, pageUrl, hdrs } = fund;
      const instrDir = INSTRUCTIONS_DIR;
      fs.mkdirSync(instrDir, { recursive: true });
      const safeBase = n.replace(/[^a-z0-9-]/gi, '_');
      const pdfName = `${safeBase}_brickinstructions.pdf`;
      const pdfDest = path.join(instrDir, pdfName);
      const relPath = `/data/instructions/${pdfName}`;
      const desc = `Anleitung ${n} (BrickInstructions)`;
      await k.instructions.rememberInstruction(n, pageUrl, desc, null);
      setImmediate(() => {
        void collectAndBuildPDF(k, baseUrl, hdrs, fund.firstImage, pdfDest, relPath, n).catch(
          logAndContinue('instructions:collectAndBuildPDF'),
        );
      });
      log.info(`[brickinstructions] Fallback triggered for ${n}`);
      return 1;
    }
  } catch (e) {
    // Exception: BrickInstructions is the last source; without it the set stays without instructions (0).
    reportError(`instructions:brickinstructions ${n}`, e);
  }
  return 0;
}

type InstructionSource = {
  url: string;
  description?: string | null | undefined;
  brickinstructions_base?: string;
  brickinstructions_hdrs?: Record<string, string>;
  brickinstructions_first?: Buffer;
};

/** The primary source could not be asked and no other one found anything: "none found" would be a
 * claim nobody checked. The job then retries, and the set detail says the sources were unreachable. */
export class InstructionSourcesUnreachable extends Error {}

/** @param ownTick The caller keeps the spacing between two sets itself;
 *   then the pauses at the end are dropped. */
export async function loadSetInstructions(k: InstructionsContext, setNumber: string, ownTick = false) {
  const n = withVersion(setNumber);

  // Remember whether a foreign server was asked: the tick should not depend on sets
  // that have long had instructions.
  fetchState(k).external = false;

  const existing = await instructionCount(k, n);
  if (existing > 0) {
    return existing;
  }

  fetchState(k).external = true; // from here on a real request is made
  const { instrList, bricksetSucceededEmpty, primaryFailed } = await instructionSources(k, n);

  if (!instrList.length && bricksetSucceededEmpty && (await bdpFallback(k, n, ownTick))) return 1;

  const biAlreadyTried = await k.instructions.hasBrickinstructions(n);
  if (!instrList.length && bricksetSucceededEmpty && !biAlreadyTried) {
    const bi = await brickinstructionsSource(k, n);
    if (bi) instrList.push(bi);
  }

  if (!instrList.length) {
    if (primaryFailed) throw new InstructionSourcesUnreachable(`instruction source for ${n} not reachable`);
    return 0;
  }
  return saveInstructions(k, n, instrList);
}

/** First the Rebrickable page, then Brickset. `bricksetSucceededEmpty`: Brickset
 * answered without instructions — only then are the further fallbacks worthwhile. */
async function instructionSources(k: InstructionsContext, n: string) {
  let instrList: InstructionSource[] = [];
  let bricksetSucceededEmpty = false;
  let primaryFailed = false;
  try {
    instrList = await k.externalSources.sources.scrapeInstructions(n);
  } catch (e) {
    reportError('instructions:read-out', e);
    primaryFailed = true;
  }
  if (!instrList.length) {
    const bs = await attempts('instructions:brickset', k.externalSources.sources.brickset.getInstructions(n));
    instrList = bs.ok ? bs.value.instructions || [] : [];
    // usesFallback false means quota exhausted. An error is not an answer —
    // both stay in the queue.
    bricksetSucceededEmpty = bs.ok && bs.value.usesFallback && instrList.length === 0;
  }
  return { instrList, bricksetSucceededEmpty, primaryFailed };
}

/** What the set detail says while no instructions are there: still being looked for, or the last attempt
 * could not reach the source. 'none': the sources answered and had none (or nobody asked yet). */
export async function instructionFetchState(
  k: InstructionsContext,
  setNumber: string,
): Promise<'none' | 'pending' | 'unreachable'> {
  const job = await k.jobTracking.sharedJob('instructions', `instructions:${withVersion(setNumber)}`);
  if (!job) return 'none';
  if (job.status === 'error' || ((job.status === 'pending' || job.status === 'running') && job.error_message))
    return 'unreachable';
  return job.status === 'pending' || job.status === 'running' ? 'pending' : 'none';
}

/** Straight to disk, no buffer for large PDFs; the pause also after a failure. */
async function bdpFallback(k: InstructionsContext, n: string, ownTick: boolean): Promise<boolean> {
  try {
    const baseNum = withoutVersion(n);
    const bdpUrl = `https://bdpinstructions.s3.amazonaws.com/${pathSegment(baseNum)}.pdf`;
    const safeBase = n.replace(/[^a-z0-9-]/gi, '_');
    const pdfName = `${safeBase}_bdp.pdf`;
    const instrDir = INSTRUCTIONS_DIR;
    fs.mkdirSync(instrDir, { recursive: true });
    const pdfDest = path.join(instrDir, pdfName);
    const relPath = `/data/instructions/${pdfName}`;
    const ok = await k.externalSources.sources.downloadFile(bdpUrl, pdfDest, undefined, PDF_START);
    if (ok) {
      log.info(`[instr] BDP fallback downloaded: ${bdpUrl}`);
      await k.instructions.rememberInstruction(n, bdpUrl, `Anleitung ${n} (BDP)`, relPath);
      if (!ownTick) await sleep(5000);
      return true;
    }
  } catch (e) {
    // Exception: the BDP fallback is one of several sources; false lets the next one be asked.
    reportError(`instructions:bdp ${n}`, e);
  }
  if (!ownTick) await sleep(5000);
  return false;
}

async function brickinstructionsSource(k: InstructionsContext, n: string): Promise<InstructionSource | null> {
  try {
    const fund = await brickinstructionsFund(k, n);
    if (!fund) return null;
    const { baseUrl, pageUrl, hdrs } = fund;
    return {
      url: pageUrl,
      description: `Anleitung ${n} (BrickInstructions)`,
      brickinstructions_base: baseUrl,
      brickinstructions_hdrs: hdrs,
      brickinstructions_first: fund.firstImage,
    };
  } catch (e) {
    // Exception: the search then shows the remaining sources; null here means "no preview".
    reportError(`instructions:brickinstructions-probe ${n}`, e);
    return null;
  }
}

/** Image pages from BrickInstructions are turned into a PDF in the background. */
async function saveInstructions(k: InstructionsContext, n: string, instrList: InstructionSource[]): Promise<number> {
  const instrDir = INSTRUCTIONS_DIR;
  fs.mkdirSync(instrDir, { recursive: true });
  let saved = 0;
  for (let i = 0; i < instrList.length; i++) {
    const instr = instrList[i];
    if (!instr?.url) continue;
    const safeBase = n.replace(/[^a-z0-9-]/gi, '_');
    if (instr.brickinstructions_base && instr.brickinstructions_hdrs && instr.brickinstructions_first) {
      const pdfName = `${safeBase}_brickinstructions.pdf`;
      const pdfDest = path.join(instrDir, pdfName);
      const relPath = `/data/instructions/${pdfName}`;
      await k.instructions.rememberInstruction(n, instr.url, instr.description ?? null, null);
      saved++;
      const { brickinstructions_base: basis, brickinstructions_hdrs: header, brickinstructions_first: first } = instr;
      setImmediate(() => {
        void collectAndBuildPDF(k, basis, header, first, pdfDest, relPath, n).catch(
          logAndContinue('instructions:collectAndBuildPDF'),
        );
      });
      continue;
    }
    const safeName = `${safeBase}_${i + 1}.pdf`;
    const dest = path.join(instrDir, safeName);
    const relPath = `/data/instructions/${safeName}`;
    const ok = await k.externalSources.sources.downloadFile(instr.url, dest, undefined, PDF_START);
    await k.instructions.rememberInstruction(n, instr.url, instr.description || `Anleitung ${n}`, ok ? relPath : null);
    saved++;
    if (i < instrList.length - 1) await sleep(200);
  }

  return saved;
}

async function collectAndBuildPDF(
  k: InstructionsContext,
  baseUrl: string,
  hdrs: Record<string, string>,
  firstPageBuf: Buffer,
  pdfDest: string,
  relPath: string,
  setNumber: string,
) {
  const imageBuffers = [firstPageBuf];
  for (let p = 2; p <= 99; p++) {
    await sleep(500);
    try {
      const r = await k.externalSources.sources.instructionImage(
        `${baseUrl}/${String(p).padStart(3, '0')}.jpg`,
        hdrs,
        8000,
      );
      if (r.status !== 200 || !r.buffer || r.buffer.length < 500) break;
      imageBuffers.push(r.buffer);
    } catch (_) {
      break;
    }
  }
  log.info(`  Building PDF for ${setNumber}: ${imageBuffers.length} pages`);
  await sleep(100);
  const ok = await buildImagePDF_fromBuffers(imageBuffers, pdfDest);
  if (ok) {
    await k.instructions.setInstructionFile(relPath, setNumber);
    log.info(`  ✅ PDF ready for ${setNumber}`);
  }
}

/** Written beside the target and renamed: a reader never gets half a PDF, and a leftover file
 * (cut off, or unreadable because another uid wrote it) is replaced instead of counting as done. */
async function buildImagePDF_fromBuffers(imgBuffers: Buffer[], destPath: string): Promise<boolean> {
  const pdf = await pdfFromImages(imgBuffers);
  if (!pdf) return false;
  const part = `${destPath}.${crypto.randomBytes(4).toString('hex')}.part`;
  try {
    await fs.promises.writeFile(part, pdf);
    await fs.promises.rename(part, destPath);
    return true;
  } catch (e) {
    reportError('instructions:write-pdf', e);
    await fs.promises.rm(part, { force: true });
    return false;
  }
}

function pdfFromImages(imgBuffers: Buffer[]): Promise<Buffer | null> {
  return new Promise(resolve => {
    try {
      const doc = new PDFDocument({ autoFirstPage: false, margin: 0 });
      const chunks: Buffer[] = [];
      doc.on('data', (d: Buffer) => chunks.push(d));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', () => resolve(null));
      for (const buf of imgBuffers) {
        try {
          doc.addPage({ size: 'A4', layout: 'landscape', margin: 0 });
          doc.image(buf, 0, 0, { fit: [doc.page.width, doc.page.height], align: 'center', valign: 'center' });
        } catch (e) {
          reportError('instructions:image', e);
        }
      }
      doc.end();
    } catch (_) {
      resolve(null);
    }
  });
}
