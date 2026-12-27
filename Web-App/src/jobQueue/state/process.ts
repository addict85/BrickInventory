import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import * as repo from '../repository/jobs';
import { reportError } from '../../infra/error';
import type { JobsContext } from '../context';

/** Every claim carries its process's identifier. A process that ends hard
 * (memory, power failure) returns nothing; its lock, however, ends with the
 * connection, and the next start takes over immediately instead of after the deadline. */
export const PROCESS = randomUUID();

export const newLockHolderId = (): string => `${PROCESS}/${randomUUID()}`;

const RETRY_MIN_MS = 500,
  RETRY_MAX_MS = 30_000;

/** The lock connection belongs to the access whose pool it comes from. */
const lock = (k: JobsContext) =>
  k.compartments.slot('processLock', () => ({
    client: null as PoolClient | null,
    retry: null as NodeJS.Timeout | null,
  }));

async function holdLock(k: JobsContext): Promise<PoolClient> {
  const c = await k.db.systemPool.connect();
  let lost = false;
  c.on('error', e => {
    if (lost) return;
    lost = true;
    reportError('jobs:process-lock', e);
    c.release(true);
    const s = lock(k);
    if (s.client !== c) return;
    s.client = null;
    regain(k, RETRY_MIN_MS);
  });
  try {
    await repo.holdProcessLock(c, PROCESS);
  } catch (e) {
    if (!lost) c.release(true);
    lost = true;
    throw e;
  }
  return c;
}

/** The lock went with its connection. Until it is held again a second jobs process would take this one for dead and
 * run its jobs a second time, so it is tried until the database is back. */
function regain(k: JobsContext, waitMs: number): void {
  const s = lock(k);
  s.retry = setTimeout(() => {
    holdLock(k).then(
      c => {
        // Deregistered meanwhile: nobody would give the connection back.
        if (s.retry === null) return c.release(true);
        s.retry = null;
        s.client = c;
      },
      (e: unknown) => {
        reportError('jobs:process-lock', e);
        if (s.retry !== null) regain(k, Math.min(waitMs * 2, RETRY_MAX_MS));
      },
    );
  }, waitMs);
  s.retry.unref();
}

/** @returns jobs taken over from dead processes */
export async function registerProcess(k: JobsContext): Promise<number> {
  const s = lock(k);
  s.client ??= await holdLock(k);
  return repo.giveOrphanedBack(s.client, PROCESS);
}

export function deregisterProcess(k: JobsContext): void {
  const s = lock(k);
  if (s.retry) clearTimeout(s.retry);
  s.retry = null;
  s.client?.release(true);
  s.client = null;
}
