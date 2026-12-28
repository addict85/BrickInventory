import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { newPool, type Pool } from './bcryptPool';
import { processWide } from '../../infra/processWide';

/** Every password check costs computing time and memory (argon2id, old bcrypt hashes, passwordHash.ts).
 * The throttles per address and account do not help against many addresses; this limit fixes the
 * number of concurrent runs, and whoever would have to wait too long gets 503. */
export class HashOverload extends Error {
  status = 503;
  code = 'server_busy' as const;
  constructor() {
    super('password hashing: too many concurrent checks');
  }
}

export interface Gate {
  /** priority: to the front of the queue and never rejected because of its length. */
  run<T>(work: () => Promise<T>, priority?: boolean): Promise<T>;
  state(): { running: number; waiting: number };
}

/** @internal only tests read it */
export function newLimit(concurrent: number, waitingAtMost: number, waitTimeMs: number): Gate {
  let running = 0;
  const queue: (() => void)[] = [];
  const slot = (priority: boolean): Promise<void> => {
    if (running < concurrent) {
      running++;
      return Promise.resolve();
    }
    if (!priority && queue.length >= waitingAtMost) return Promise.reject(new HashOverload());
    return new Promise((next, cancel) => {
      const go = () => {
        clearTimeout(deadline);
        next();
      };
      const deadline = setTimeout(() => {
        queue.splice(queue.indexOf(go), 1);
        cancel(new HashOverload());
      }, waitTimeMs);
      if (priority) queue.unshift(go);
      else queue.push(go);
    });
  };
  // The free slot goes directly to the next waiting one, `running` then stays the same.
  const free = () => {
    const next = queue.shift();
    if (next) next();
    else running--;
  };
  return {
    async run(work, priority = false) {
      await slot(priority);
      try {
        return await work();
      } finally {
        free();
      }
    },
    state: () => ({ running, waiting: queue.length }),
  };
}

/** Cores according to the cgroup quota (v2 cpu.max, v1 cfs_quota), null without a quota.
 * @internal only tests read it */
export function quotaCores(root = '/sys/fs/cgroup'): number | null {
  const read = (f: string) => {
    try {
      return fs.readFileSync(path.join(root, f), 'utf8').trim();
    } catch {
      return '';
    }
  };
  const [v2q, v2p] = read('cpu.max').split(/\s+/);
  const [quote, period] = v2q
    ? [Number(v2q), Number(v2p)]
    : [Number(read('cpu/cpu.cfs_quota_us')), Number(read('cpu/cpu.cfs_period_us'))];
  return quote > 0 && period > 0 ? Math.max(1, Math.ceil(quote / period)) : null;
}

/** Every worker holds memory of its own; the host's cores say nothing about the
 * container's memory limit. BCRYPT_WORKERS raises the default of 4.
 * @internal only tests read it */
export function bcryptWorkers(
  assigned: number | null,
  cores = os.availableParallelism(),
  quota = quotaCores(),
): number {
  return assigned ?? Math.max(2, Math.min(cores, quota ?? cores, 4));
}

const B = processWide('bcrypt', () => ({ gate: null as Gate | null, pool: null as Pool | null }));

/** createAccount sizes it from k.config; the first size holds, because the workers serve every access
 * of the process. A tool without the account area gets the default. */
export function sizeBcrypt(assigned: number | null): void {
  if (B.gate) return;
  const cores = bcryptWorkers(assigned);
  B.gate = newLimit(cores, cores * 8, 5000);
  B.pool = newPool(cores);
}
const sized = () => {
  sizeBcrypt(null);
  return B as { gate: Gate; pool: Pool };
};

export const hashGate: Gate = {
  run: (work, priority) => sized().gate.run(work, priority),
  state: () => sized().gate.state(),
};
export const bcryptPool: Pool = {
  hash: (password, rounds) => sized().pool.hash(password, rounds),
  compare: (password, hash) => sized().pool.compare(password, hash),
  state: () => sized().pool.state(),
  finish: () => sized().pool.finish(),
};
