/** A set's instructions: uploaded and automatically fetched ones. */
import { withoutMissingFile } from '../../infra/error';
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT, DATA_DIR } from '../../infra/appPaths';
import { mergeInstructions } from '../../instructions';
import { findSetInScope } from '../addSet';
import { normalizeSetNumber, possibleSetNumber } from '../../contract/setNumber';
import { failDomain, notFound } from '../../infra/errorTexts';
import { inSystemContext } from '../../infra/accountContext';
import * as repo from '../repository/setDetail';
import { attempt, valueOr } from '../../infra/result';
import type { SetsContext } from '../context';

/** @param bytes the file's size: the row books it for the upload quota (migration 0252). */
export async function rememberInstruction(
  k: SetsContext,
  uid: number,
  sn: string,
  filePath: string,
  description: string,
  bytes: number,
) {
  await repo.insertInstruction(k.db, uid, sn, filePath, description, filePath, bytes);
}

export function uploadedBytes(k: SetsContext, uid: number): Promise<number> {
  return repo.uploadedBytes(k.db, uid);
}

export function uploadBytesTotal(k: SetsContext): Promise<number> {
  return repo.uploadBytesTotal(k.db);
}

const MEASURE_BATCH = 200;

/** Rows from before migration 0252 carry no size yet; a missing file counts 0, so it is not asked again.
 * Runs in the hourly cleanup until every row is measured. @returns how many rows were measured */
export async function measureUploads(k: SetsContext): Promise<number> {
  let n = 0;
  for (let rows = await repo.unmeasuredUploads(k.db, MEASURE_BATCH); rows.length; ) {
    for (const row of rows) {
      const stat = await fs.promises
        .stat(path.join(APP_ROOT, row.local_path.slice(1)))
        .catch(withoutMissingFile('instructions:measure', null));
      // A row this frame may not write would come back forever.
      if (!(await repo.setUploadBytes(k.db, row.id, stat?.size ?? 0)).changes) return n;
      n++;
    }
    rows = await repo.unmeasuredUploads(k.db, MEASURE_BATCH);
  }
  return n;
}

/** The file stays as long as another row points to it. */
export async function deleteInstruction(k: SetsContext, uid: number, id: number): Promise<void> {
  const instr = (await repo.instructionPath(k.db, id, uid)) ?? notFound();
  await repo.deleteInstructionRow(k.db, id, uid);
  if (!instr.local_path?.startsWith('/data/uploads/')) return;
  // If the database does not know whether anyone still needs the file, it stays. Another
  // account's row is hidden by row security; that is why the question is asked in the system frame.
  const filePath = instr.local_path;
  const rest = valueOr(
    await attempt(
      'sets:instruction-still-used',
      inSystemContext('shared instruction file', () => repo.instructionFileUsed(k.db, filePath)),
    ),
    { ok: 1 },
  );
  // The entry is already gone; a leftover file only costs space.
  if (!rest)
    await fs.promises
      .unlink(path.join(APP_ROOT, instr.local_path.slice(1)))
      .catch(withoutMissingFile('instructions:delete-file'));
}

/** The instructions are shared: only the admin may replace them (an empty
 * fetch would otherwise delete them for everyone). Others fetch what is missing, once per set and day. */
export async function reloadInstructions(k: SetsContext, uid: number, raw: string, admin: boolean) {
  const sn = normalizeSetNumber(raw);
  if (!possibleSetNumber(sn)) failDomain('invalid', 'set_number_invalid');
  if (admin) await k.instructions.deleteInstructions(sn);
  else {
    if (!(await findSetInScope(k, uid, sn))) failDomain('not_found', 'set_not_found');
    if ((await k.instructions.instructionCount(sn)) > 0) failDomain('forbidden', 'admins_only');
    if (!(await k.instructions.instructionReloadAllowed(sn)))
      failDomain('too_many', 'too_many_requests', { minutes: 24 * 60 });
  }
  const job = await k.instructions.enqueueInstruction(sn, { now: true });
  const instructions = mergeInstructions(await k.instructions.instructionsOfSet(sn), []);
  return { instructions, job };
}

/** Uploaded instructions live per account in a folder of its own below. */
export const INSTRUCTION_ROOT = path.join(DATA_DIR, 'uploads');
