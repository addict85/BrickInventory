import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { INSTRUCTIONS_DIR, dirReady } from '../infra/appPaths';
import { setTimeout as sleep } from 'node:timers/promises';
import { reportError } from '../infra/error';
import { checkAbort, type JobRun, type Payload } from '../jobQueue';
import { imagePdfInThread } from './pdf/pdfDrawing';
import { withVersion, withoutVersion } from '../contract/setNumber';
import { pathSegment } from '../infra/externalAddresses';
import { attempt } from '../infra/result';
import type { InstructionsContext } from './context';
import { apiUserAgent } from '../infra/appVersion';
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

export async function instructionsOfSet(k: InstructionsContext, setNumber: string) {
  return k.instructions.instructionsForSet(withVersion(setNumber));
}

/** First the automatically imported ones, then the self-uploaded ones. */
export function mergeInstructions<A extends object, B extends object>(shared: A[], own: B[]) {
  return [...shared.map(i => ({ ...i, is_manual: false })), ...own.map(i => ({ ...i, is_manual: true }))];
}

/** Once per set and day for everyone: reloading deletes for everyone and costs
 * quota. In ONE statement so that two requests do not both get through. */
export async function instructionReloadAllowed(k: InstructionsContext, setNumber: string): Promise<boolean> {
  return k.throttle.oncePerDay(`anleitung-neu|${withVersion(setNumber)}`);
}

export async function deleteInstructions(k: InstructionsContext, setNumber: string) {
  return k.instructions.deleteInstructionsForSet(withVersion(setNumber));
}

const brickinstructionsHeaders = (pageUrl: string) => ({
  'User-Agent': apiUserAgent(),
  Referer: pageUrl,
});
const pageImageUrl = (baseUrl: string, page: number) => `${baseUrl}/${String(page).padStart(3, '0')}.jpg`;

// One find for creating and searching.
async function findBrickinstructions(k: InstructionsContext, n: string) {
  if (!(await k.externalSources.instructionScansOn())) return null;
  const baseNum = pathSegment(withoutVersion(n));
  const folder = String(Math.floor(parseInt(baseNum, 10) / 1000) * 1000).padStart(5, '0');
  const baseUrl = `https://lego.brickinstructions.com/instructions/${folder}/${baseNum}`;
  const pageUrl = `https://lego.brickinstructions.com/lego_instructions/set/${baseNum}/`;
  const hdrs = brickinstructionsHeaders(pageUrl);
  const probe = await k.externalSources.sources.instructionImage(pageImageUrl(baseUrl, 1), hdrs, 3000);
  if (probe.status !== 200 || !probe.buffer || probe.buffer.length <= 500) return null;
  return { baseUrl, pageUrl };
}

/** The file names of a set's BrickInstructions PDF. */
function brickinstructionsTarget(n: string) {
  const pdfName = `${n.replace(/[^a-z0-9-]/gi, '_')}_brickinstructions.pdf`;
  return { pdfDest: path.join(INSTRUCTIONS_DIR, pdfName), relPath: `/data/instructions/${pdfName}` };
}

/** Up to 99 pages with spacing take minutes: a job of their own (instruction_pdf), so a restart or a
 * second process neither loses nor doubles the work, and the queue keeps the spacing to the source. */
function enqueueImagePdf(k: InstructionsContext, n: string, baseUrl: string, pageUrl: string) {
  return k.jobQueue.enqueue(
    'instruction_pdf',
    { set_number: n, base_url: baseUrl, page_url: pageUrl },
    { key: `instruction_pdf:${n}`, maxAttempts: 3 },
  );
}

export async function scrapeInstructionsFromFallback(k: InstructionsContext, setNumber: string) {
  const n = withVersion(setNumber);
  const existing = await instructionCount(k, n);
  if (existing > 0) return existing;
  const biAlreadyTried = await k.instructions.hasBrickinstructions(n);
  if (biAlreadyTried) return 0;
  try {
    const found = await findBrickinstructions(k, n);
    if (found) {
      const desc = `Anleitung ${n} (BrickInstructions)`;
      await k.instructions.rememberInstruction(n, found.pageUrl, desc, null);
      await enqueueImagePdf(k, n, found.baseUrl, found.pageUrl);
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
  /** Image pages at BrickInstructions; `url` is then their page. */
  brickinstructions_base?: string;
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
    const bs = await attempt('instructions:brickset', k.externalSources.sources.brickset.getInstructions(n));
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
    await dirReady(instrDir);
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
    const found = await findBrickinstructions(k, n);
    if (!found) return null;
    return {
      url: found.pageUrl,
      description: `Anleitung ${n} (BrickInstructions)`,
      brickinstructions_base: found.baseUrl,
    };
  } catch (e) {
    // Exception: the search then shows the remaining sources; null here means "no preview".
    reportError(`instructions:brickinstructions-probe ${n}`, e);
    return null;
  }
}

/** Image pages from BrickInstructions become a PDF in their own job (instruction_pdf). */
async function saveInstructions(k: InstructionsContext, n: string, instrList: InstructionSource[]): Promise<number> {
  const instrDir = INSTRUCTIONS_DIR;
  await dirReady(instrDir);
  let saved = 0;
  for (let i = 0; i < instrList.length; i++) {
    const instr = instrList[i];
    if (!instr?.url) continue;
    const safeBase = n.replace(/[^a-z0-9-]/gi, '_');
    if (instr.brickinstructions_base) {
      await k.instructions.rememberInstruction(n, instr.url, instr.description ?? null, null);
      await enqueueImagePdf(k, n, instr.brickinstructions_base, instr.url);
      saved++;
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

const MAX_PAGES = 99;
/** Spacing between two page fetches: the source is a small site that blocks bursts. */
const PAGE_SPACING_MS = 500;

/** Each page goes to disk as it arrives; at most one image is in memory. The first missing page ends
 * the instructions. @returns the page files in order */
async function fetchPages(k: InstructionsContext, n: Payload<'instruction_pdf'>, dir: string, run?: JobRun) {
  const hdrs = brickinstructionsHeaders(n.page_url);
  const pages: string[] = [];
  for (let p = 1; p <= MAX_PAGES; p++) {
    checkAbort(run);
    if (p > 1) await sleep(PAGE_SPACING_MS);
    const r = await k.externalSources.sources
      .instructionImage(pageImageUrl(n.base_url, p), hdrs, 8000)
      .catch((e: unknown) => {
        // Exception: a failed page ends the instructions like a missing one; the pages so far still count.
        reportError(`instructions:page ${n.set_number} ${p}`, e);
        return null;
      });
    if (r?.status !== 200 || !r.buffer || r.buffer.length < 500) break;
    const file = path.join(dir, `${String(p).padStart(3, '0')}.jpg`);
    await fs.promises.writeFile(file, r.buffer);
    pages.push(file);
    await run?.progress?.({ done: p, total: MAX_PAGES });
  }
  return pages;
}

/** The job instruction_pdf. Written beside the target and renamed: a reader never gets half a PDF, and a
 * leftover file (cut off, or unreadable because another uid wrote it) is replaced instead of counting as done. */
export async function buildInstructionPdf(
  k: InstructionsContext,
  n: Payload<'instruction_pdf'>,
  run?: JobRun,
): Promise<void> {
  // Queued before the switch went off: the link stays, no page is fetched.
  if (!(await k.externalSources.instructionScansOn())) return;
  const { pdfDest, relPath } = brickinstructionsTarget(n.set_number);
  await dirReady(INSTRUCTIONS_DIR);
  const work = `${pdfDest}.${crypto.randomBytes(4).toString('hex')}`;
  const pagesDir = `${work}.pages`;
  const part = `${work}.part`;
  await fs.promises.mkdir(pagesDir);
  try {
    const pages = await fetchPages(k, n, pagesDir, run);
    if (!pages.length) return;
    log.info(`  Building PDF for ${n.set_number}: ${pages.length} pages`);
    await imagePdfInThread(pages, part);
    await fs.promises.rename(part, pdfDest);
    await k.instructions.setInstructionFile(relPath, n.set_number);
    log.info(`  PDF ready for ${n.set_number}`);
  } finally {
    await Promise.all([
      fs.promises.rm(pagesDir, { recursive: true, force: true }),
      fs.promises.rm(part, { force: true }),
    ]);
  }
}
