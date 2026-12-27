import path from 'node:path';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import { PDF_JOB_DIR, fileExists } from '../../infra/appPaths';
import { reportError, withoutMissingFile } from '../../infra/error';
import { DomainError, failDomain, notFound, type Language } from '../../infra/errorTexts';
import type { PayloadInput } from '../../jobQueue';
import { withVersion } from '../../contract/setNumber';
import type { InstructionsContext } from '../context';

/** Every status change wakes the status streams (onJobStatus) with this key. */
export const pdfKey = (id: string) => `pdf:${id}`;

/** The identifier becomes the file name, so everything else is rejected. The old
 * form stays valid so that jobs remain retrievable across an update. */
const JOB_ID_RE = /^\d{10,16}-[a-z0-9]{4,12}$/;
/** @internal only tests read it */
export function validJobId(id: string): boolean {
  return JOB_ID_RE.test(id);
}

export function pdfFilePath(id: string): string | null {
  return validJobId(id) ? path.join(PDF_JOB_DIR, `${id}.pdf`) : null;
}

export type PdfJob = {
  status: 'running' | 'done' | 'error';
  error: string | null;
  user_id: number;
  missingImages?: number | null;
  etaSeconds?: number | null;
};

const STATUS: Record<string, PdfJob['status']> = { pending: 'running', running: 'running', done: 'done' };

/** Under row security and filtered by account: a foreign job is no job. */
export async function readJob(k: InstructionsContext, id: string, uid: number): Promise<PdfJob | null> {
  const row = await k.jobTracking.ownJob('pdf', pdfKey(id), uid);
  const { missingImages, etaSeconds } = row?.progress ?? {};
  return row
    ? {
        status: STATUS[row.status] ?? 'error',
        error: row.status === 'done' ? null : (row.error_message ?? null),
        user_id: Number(row.user_id),
        missingImages: typeof missingImages === 'number' ? missingImages : null,
        etaSeconds: typeof etaSeconds === 'number' ? etaSeconds : null,
      }
    : null;
}

/** `status` shows the UI how far a not-yet-finished job has progressed. */
export async function finishedFile(k: InstructionsContext, id: string, uid: number): Promise<string> {
  const job = await readJob(k, id, uid);
  if (!job) notFound('job_not_found');
  if (job.status !== 'done') throw new DomainError('conflict', 'pdf_not_ready', undefined, { status: job.status });
  const file = pdfFilePath(id);
  if (!file || !(await fileExists(file))) failDomain('gone', 'pdf_not_available');
  return file;
}

/** After delivery the job and its file go together. The file only once the row was the account's own:
 * the identifier comes from the request. */
export async function deleteJob(k: InstructionsContext, id: string, uid: number): Promise<void> {
  const file = pdfFilePath(id);
  if ((await k.jobTracking.deleteOwn('pdf', pdfKey(id), uid)) && file)
    await fsp.unlink(file).catch(withoutMissingFile('pdf:delete-file'));
}

const PDF_JOB_TTL = 10 * 60 * 1000;
/** Per user: one job loads hundreds of images. */
const MAX_JOBS_PER_USER = 2;

/** Not guessable, but sortable.
 * @internal only tests read it */
export function newJobId(now: number): string {
  return `${now}-${crypto.randomBytes(6).toString('hex')}`;
}

export async function cleanOldPdfJobs(k: InstructionsContext) {
  for (const key of await k.jobTracking.deleteEnded('pdf', PDF_JOB_TTL / 1000)) {
    const file = pdfFilePath(key.slice('pdf:'.length));
    if (file) await fsp.unlink(file).catch(withoutMissingFile('pdf:delete-file'));
  }
  const files = await fsp.readdir(PDF_JOB_DIR).catch((e: unknown) => {
    withoutMissingFile('pdf:read-folder')(e);
    return [] as string[];
  });
  for (const f of files) {
    const fp = path.join(PDF_JOB_DIR, f);
    const st = await fsp.stat(fp).catch(withoutMissingFile('pdf:check-file'));
    if (st && k.clock.now() - st.mtimeMs > PDF_JOB_TTL)
      await fsp.unlink(fp).catch(withoutMissingFile('pdf:delete-file'));
  }
}

/** The waiting time depends on this (about one image per second). */
async function countMissingImages(
  k: InstructionsContext,
  sets: Array<{ set_number?: unknown }>,
  parts: Array<{ image_local?: string | null | undefined; image_url?: string | null | undefined }>,
) {
  let absent = parts.filter(p => !p.image_local && p.image_url).length;
  const numbers = new Set<string>();
  for (const s of sets || []) {
    const raw = String(s?.set_number || '').trim();
    if (!raw) continue;
    numbers.add(withVersion(raw));
  }
  if (!numbers.size) return absent;
  try {
    const r = await k.catalogSync.missingCatalogImages([...numbers]);
    const c = Number(r?.c);
    if (Number.isFinite(c)) absent = c;
  } catch (e) {
    reportError('pdf:estimate-wait', e);
  }
  return absent;
}

/** If MAX_JOBS_PER_USER are already running, there is no identifier but their count. */
export async function startPdfJob(
  k: InstructionsContext,
  uid: number,
  sets: PayloadInput<'pdf'>['sets'],
  parts: PayloadInput<'pdf'>['parts'],
  language: Language,
): Promise<{ jobId: string } | { running: number }> {
  const runningJobs = await k.jobTracking.countRunning('pdf', uid, PDF_JOB_TTL / 1000);
  if (runningJobs >= MAX_JOBS_PER_USER) return { running: runningJobs };
  const jobId = newJobId(k.clock.now());
  // The client's image details do not go into the job: the images come from the catalog.
  const withoutImages = parts.map(p => ({ ...p, image_url: undefined, image_local: undefined }));
  const missingImages = await countMissingImages(k, sets, parts);
  await k.jobQueue.enqueue(
    'pdf',
    { job_id: jobId, user_id: uid, sets, parts: withoutImages, language },
    {
      userId: uid,
      maxAttempts: 2,
      key: pdfKey(jobId),
      progress: { missingImages, etaSeconds: Math.max(3, Math.round(missingImages) + 3) },
    },
  );
  return { jobId };
}
