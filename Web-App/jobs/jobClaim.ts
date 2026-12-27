/** Which row a worker claims next, and the start of its run. */
import { newLockHolderId } from '../src/jobQueue';
import type { JobsServices, JobKind } from '../src/jobQueue';
import { logAndContinue } from '../src/infra/error';
import { backToTable } from './jobLease';
import { runJob, type HandlerTable, type Run } from './jobDispatch';

/** What a worker hands in to claim: its kinds, the running runs and whether it is ending. */
export interface Claimer {
  d: JobsServices;
  handlers: HandlerTable;
  kinds: string[];
  exclusive: string[];
  /** Kinds someone waits for; the last free place takes only these. */
  interactive: string[];
  parallel: number;
  deadlineSec: number;
  running: Map<string, Run>;
  isEnded: () => boolean;
  /** The exclusive kinds are known to the queue before the first claim. */
  ready: Promise<unknown>;
}

/** With one place for everything there is none to keep free. */
function claimableKinds(c: Claimer): string[] {
  if (c.parallel < 2 || !c.interactive.length) return c.kinds;
  const others = [...c.running.values()].filter(l => !c.interactive.includes(l.a.type)).length;
  return others >= c.parallel - 1 ? c.interactive : c.kinds;
}

/** Claims the next due row and starts its run; a row claimed while the worker ends goes straight back. */
export async function claimAndStart(c: Claimer): Promise<Run | null> {
  await c.ready;
  const a = await c.d.claimJob(
    claimableKinds(c),
    c.deadlineSec,
    newLockHolderId(),
    c.exclusive,
    [...c.running.keys()],
    c.interactive,
  );
  if (!a) return null;
  if (c.isEnded()) {
    await backToTable(c.d, a);
    return null;
  }
  const ac = new AbortController();
  const current: Run = { a, ac, done: Promise.resolve() };
  c.running.set(a.id, current);
  // No frame around the run: the execution sets it per account (runAsJobAccount).
  current.done = runJob(c.d, a, ac, c.handlers[a.type], c.deadlineSec, c.isEnded)
    .catch(logAndContinue(`jobs:${a.type}`))
    .finally(() => c.running.delete(a.id));
  return current;
}

export function createClaimer(
  d: JobsServices,
  handlers: HandlerTable,
  o: Pick<Claimer, 'parallel' | 'deadlineSec' | 'running' | 'isEnded'>,
): Claimer {
  const kinds = Object.keys(handlers);
  const exclusive = kinds.filter(a => handlers[a as JobKind]?.exclusive);
  const interactive = kinds.filter(a => handlers[a as JobKind]?.interactive);
  const ready = d.rememberExclusive(exclusive).catch(logAndContinue('jobs:exclusive'));
  return { d, handlers, kinds, exclusive, interactive, ready, ...o };
}
