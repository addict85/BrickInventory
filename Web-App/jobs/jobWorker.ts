/** The job worker: claims rows, starts runs (jobDispatch.ts) and keeps the pump going; lease and
 * failure handling live in jobLease.ts and jobFailure.ts. */
import { JobMove, type JobsServices, type JobKind } from '../src/jobQueue';
import { logAndContinue, reportError } from '../src/infra/error';
import { DEFAULT } from '../src/infra/config';
import { log } from '../src/infra/log';
import { claimAndStart, interruptRunning, type Claimer, type HandlerTable, type Run } from './jobDispatch';

export type { HandlerTable } from './jobDispatch';

export interface WorkerOptions {
  parallel?: number;
  tickMs?: number;
  deadlineSec?: number;
}

/** Several workers share the work via SKIP LOCKED; the NOTIFY on enqueueing wakes earlier than the tick. */
function createWorker(d: JobsServices, editor: HandlerTable, o: WorkerOptions = {}) {
  const kinds = Object.keys(editor);
  const exclusive = kinds.filter(a => editor[a as JobKind]?.exclusive);
  // The start passes the configured values (startup/jobsProcess.ts); tests create workers without them.
  const parallel = Math.max(1, o.parallel ?? DEFAULT.jobParallel);
  const deadlineSec = o.deadlineSec ?? DEFAULT.jobDeadlineSec;
  const running = new Map<string, Run>();
  let ended = false,
    started = false,
    pumps = false;
  let tick: NodeJS.Timeout | null = null;
  let deregister: (() => void)[] = [];
  // At the end of every round: the heartbeat depends on it (startup/jobsProcess.ts).
  let lastRound = Number.NEGATIVE_INFINITY;

  const ready = d.rememberExclusive(exclusive).catch(logAndContinue('jobs:exclusive'));
  const claimer: Claimer = { d, editor, kinds, exclusive, deadlineSec, running, isEnded: () => ended, ready };
  const receiptsAndStart = () => claimAndStart(claimer);

  async function processOne(): Promise<boolean> {
    const l = await receiptsAndStart();
    if (!l) return false;
    await l.done;
    return true;
  }

  // The running round, so stop() can wait for a claim that
  // is currently in the database: it would otherwise arrive after shutdown and
  // stay on 'running' until its deadline expires.
  let pumpRun: Promise<void> = Promise.resolve();

  function pump(): Promise<void> {
    if (pumps || ended) return pumpRun;
    pumps = true;
    pumpRun = round();
    return pumpRun;
  }

  async function round(): Promise<void> {
    try {
      while (!ended && running.size < parallel) {
        const l = await receiptsAndStart();
        if (!l) break;
        void l.done.finally(() => {
          void pump();
        });
      }
    } catch (e) {
      // The round ends; the next tick or a NOTIFY tries again.
      reportError('jobs:lease', e);
    } finally {
      pumps = false;
      lastRound = performance.now();
    }
  }
  const woken = () => {
    void pump();
  };

  function launch(): void {
    if (started) return;
    started = true;
    lastRound = performance.now();
    deregister = [d.atNewJob(woken), d.atJobStatus(s => d.checkMembership(running.values(), s))];
    tick = setInterval(woken, o.tickMs ?? 5000);
    tick.unref();
    void pump();
  }

  async function stop(waitMs = 3000): Promise<void> {
    ended = true;
    if (tick) clearInterval(tick);
    for (const ab of deregister) ab();
    await pumpRun;
    const rest = await interruptRunning(d, running, waitMs);
    log.info(`[jobs] ended, ${rest.length} running jobs handed back`);
  }

  return { processOne, launch, stop, running: () => running.size, lastRound: () => lastRound };
}

export { JobMove, createWorker };
