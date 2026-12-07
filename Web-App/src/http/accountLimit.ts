/** How many uploads and event streams an account keeps open at the same time: one should not occupy memory
 * and process for everyone. Per process on purpose: what it protects is this process's memory, so
 * a second web process has its own slots. */
import { processWide } from '../infra/processWide';

export const CONCURRENT = { upload: 2, voucherPdf: 1, stream: 6 } as const;
export type Gate = keyof typeof CONCURRENT;

/** Per process, not per access: the slot is this process's memory (src/infra/processWide.ts). */
const places = () => processWide('accountLimit', () => new Map<string, number>());

/** @returns the release (callable several times), or null if the account is already at the limit. */
export function receiptsAccountSpace(kind: Gate, account: number): (() => void) | null {
  const key = `${kind}:${account}`;
  const open = places();
  const n = open.get(key) ?? 0;
  if (n >= CONCURRENT[kind]) return null;
  open.set(key, n + 1);
  let free = false;
  return () => {
    if (free) return;
    free = true;
    const rest = (open.get(key) ?? 1) - 1;
    if (rest > 0) open.set(key, rest);
    else open.delete(key);
  };
}

/** Catalog pages per account: each holds up to two pool connections (count and rows side by side), and a
 * burst of hundreds from one tab left every other request waiting for the pool until it timed out. Extra
 * pages wait here without a connection; beyond the waiting room they get 429 like the budget. */
export const PAGE_QUEUE = { running: 2, waiting: 8 } as const;

type Queue = { running: number; waiting: (() => void)[] };
const queues = () => processWide('pageQueue', () => new Map<number, Queue>());

/** @returns the release, or null if the account's waiting room is full. */
export async function queueForPage(account: number): Promise<(() => void) | null> {
  const all = queues();
  const q = all.get(account) ?? { running: 0, waiting: [] };
  all.set(account, q);
  if (q.running >= PAGE_QUEUE.running) {
    if (q.waiting.length >= PAGE_QUEUE.waiting) return null;
    await new Promise<void>(r => q.waiting.push(r));
  } else q.running++;
  let free = false;
  return () => {
    if (free) return;
    free = true;
    // The slot passes straight to the next waiting page; the count only drops when nobody waits.
    const next = q.waiting.shift();
    if (next) next();
    else if (--q.running === 0) all.delete(account);
  };
}

/** CDN fetches of the image proxy per account. A tile wall asks for dozens at once; a minute budget alone
 * left tiles empty for a whole minute, so the extra fetches wait here instead. Newest first: while
 * scrolling the latest request is the tile in view, and beyond the waiting room the oldest one gives way. */
export const CDN_QUEUE = { running: 6, waiting: 60 } as const;

type CdnQueue = { running: number; waiting: ((granted: boolean) => void)[] };
const cdnQueues = () => processWide('cdnQueue', () => new Map<number, CdnQueue>());

/** @returns the release, or null if the request gave way to newer ones. */
export async function queueForCdnFetch(account: number): Promise<(() => void) | null> {
  const all = cdnQueues();
  const q = all.get(account) ?? { running: 0, waiting: [] };
  all.set(account, q);
  if (q.running < CDN_QUEUE.running) q.running++;
  else if (
    !(await new Promise<boolean>(granted => {
      q.waiting.push(granted);
      if (q.waiting.length > CDN_QUEUE.waiting) q.waiting.shift()?.(false);
    }))
  )
    return null;
  let free = false;
  return () => {
    if (free) return;
    free = true;
    // The slot passes straight to the newest waiting request.
    const next = q.waiting.pop();
    if (next) next(true);
    else if (--q.running === 0) all.delete(account);
  };
}
