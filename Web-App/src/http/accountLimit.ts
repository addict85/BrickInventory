/** How many uploads and event streams an account keeps open at the same time: one should not occupy memory
 * and process for everyone. Counted across all web processes by advisory locks on one connection per process:
 * a second process behind a load balancer does not double an account's slots, and a crashed process frees its
 * slots with its connection. The page and CDN queues below guard this process's own pool and sockets. */
import { processWide } from '../infra/processWide';
import { LOCKS } from '../infra/lockNamespaces';
import { reportError } from '../infra/error';
import { failDomain } from '../infra/errorTexts';

/** @internal only tests read it */
export const CONCURRENT = { upload: 2, voucherPdf: 1, stream: 6, dataExport: 1, voucherExport: 1 } as const;
export type Gate = keyof typeof CONCURRENT;
const GATES = Object.keys(CONCURRENT) as Gate[];

/** Across all accounts: a data export holds a pool connection while it writes, and the pool is small. */
export const INSTANCE_WIDE: Partial<Record<Gate, number>> = { dataExport: 2 };
/** No account has id 0 (serial from 1), so its slots are the instance-wide ones. */
export const ALL_ACCOUNTS = 0;

/** Every upload, stream and export waits for this one connection: a database that no longer answers must cost each
 * of them seconds, not its whole time. Taking a lock without waiting for it is a matter of milliseconds. */
export const SLOT_QUERY_MS = 5_000;

/** The part of a pg Client the slots need: its own session, so the locks live as long as it does. */
export interface SlotConnection {
  query(sql: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
  on(event: 'error', listener: (e: Error) => void): unknown;
  end(): Promise<void>;
}

/** Slots this process holds per gate and account; `connect` is set at startup (server.ts). */
const slots = () =>
  processWide('accountLimit', () => ({
    held: new Map<string, Set<number>>(),
    connect: null as (() => Promise<SlotConnection>) | null,
    connection: null as Promise<SlotConnection> | null,
  }));

/** From now on the slots count across processes; without it (unit tests) only in this process. */
export function shareAccountSlots(connect: () => Promise<SlotConnection>): void {
  slots().connect = connect;
}

/** On shutdown: the connection would keep the process alive, and ending it frees the slots anyway. */
export async function closeAccountSlots(): Promise<void> {
  const s = slots();
  const open = s.connection;
  s.connect = null;
  s.connection = null;
  s.held.clear();
  if (!open) return;
  try {
    await (await open).end();
  } catch (e) {
    reportError('account-slots:close', e);
  }
}

function lockConnection(s: ReturnType<typeof slots>): Promise<SlotConnection> | null {
  if (!s.connect) return null;
  if (!s.connection) {
    const opened = s.connect().then(c => {
      // A dropped connection has released every lock with it: forget the slots and connect anew.
      c.on('error', e => {
        reportError('account-slots:connection', e);
        if (s.connection === opened) s.connection = null;
        s.held.clear();
      });
      return c;
    });
    opened.catch(() => {
      if (s.connection === opened) s.connection = null;
    });
    s.connection = opened;
  }
  return s.connection;
}

/** After a failed query the connection's state is unknown, and a query that got no answer would hold up every later
 * one. Ending it frees its locks in the database, so the slots counted here go with it. */
function dropConnection(s: ReturnType<typeof slots>, broken: Promise<SlotConnection>): void {
  if (s.connection !== broken) return;
  s.connection = null;
  s.held.clear();
  void broken.then(c => c.end()).catch(e => reportError('account-slots:drop', e));
}

/** First key: the namespace plus gate and slot; second: the account. */
const lockKey = (kind: Gate, slot: number) => LOCKS.ACCOUNT_SLOT + GATES.indexOf(kind) * 100 + slot;

/** Whether the database grants the slot; without one (`connection` null) the count of this process is enough. */
async function lockSlot(connection: Promise<SlotConnection> | null, kind: Gate, slot: number, account: number) {
  if (!connection) return true;
  const { rows } = await (await connection).query('SELECT pg_try_advisory_lock($1, $2) AS ok', [
    lockKey(kind, slot),
    account,
  ]);
  return rows[0]?.ok === true;
}

/** @returns the release (callable several times), or null if the account is already at the limit. Without the
 * database nobody knows, which is the server's trouble and not the account's: 503. */
export async function claimAccountSlot(
  kind: Gate,
  account: number,
  limit: number = CONCURRENT[kind],
): Promise<(() => void) | null> {
  const s = slots();
  const key = `${kind}:${account}`;
  const held = s.held.get(key) ?? new Set<number>();
  s.held.set(key, held);
  const giveBack = (slot: number) => {
    held.delete(slot);
    if (!held.size && s.held.get(key) === held) s.held.delete(key);
  };
  const connection = lockConnection(s);
  for (let slot = 0; slot < limit; slot++) {
    if (held.has(slot)) continue;
    // Reserved before the await, so two requests of this process never try the same slot.
    held.add(slot);
    let won: boolean;
    try {
      won = await lockSlot(connection, kind, slot, account);
    } catch (e) {
      reportError('account-slots:lock', e);
      giveBack(slot);
      if (connection) dropConnection(s, connection);
      failDomain('unavailable', 'server_busy');
    }
    if (won) return releaseOnce(() => giveBack(slot), slot, connection, kind, account);
    held.delete(slot);
  }
  if (!held.size && s.held.get(key) === held) s.held.delete(key);
  return null;
}

function releaseOnce(
  drop: () => void,
  slot: number,
  connection: Promise<SlotConnection> | null,
  kind: Gate,
  account: number,
): () => void {
  let free = false;
  return () => {
    if (free) return;
    free = true;
    if (!connection) return drop();
    // The local slot stays taken until the database has let go, so the next request cannot meet its own lock.
    void connection
      .then(c => c.query('SELECT pg_advisory_unlock($1, $2)', [lockKey(kind, slot), account]))
      .catch(e => {
        reportError('account-slots:unlock', e);
        dropConnection(slots(), connection);
      })
      .finally(drop);
  };
}

/** Heavy reads per account: a catalog page holds up to two pool connections, a finance answer one for up to
 * seconds, and a burst of them from one account left every other request waiting for the pool until it timed
 * out. Extra ones wait here without a connection; beyond the waiting room they get 429 like the budget.
 * @internal only tests read it */
export const PAGE_QUEUE = { running: 2, waiting: 8 } as const;

/** Each kind has its own places: a wall of catalog pages must not hold up the same account's finances, and
 * the guests of a share must not hold up its owner. */
export type HeavyRead = 'catalog' | 'finances' | 'guestFinances';

type Queue = { running: number; waiting: (() => void)[] };
const queues = () => processWide('pageQueue', () => new Map<string, Queue>());

/** @returns the release, or null if the account's waiting room is full. */
export async function queueForPage(account: number, kind: HeavyRead = 'catalog'): Promise<(() => void) | null> {
  const all = queues();
  const key = `${kind}:${account}`;
  const q = all.get(key) ?? { running: 0, waiting: [] };
  all.set(key, q);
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
    else if (--q.running === 0) all.delete(key);
  };
}

/** CDN fetches of the image proxy per account. A tile wall asks for dozens at once; a minute budget alone
 * left tiles empty for a whole minute, so the extra fetches wait here instead. Newest first: while
 * scrolling the latest request is the tile in view, and beyond the waiting room the oldest one gives way. */
const CDN_QUEUE = { running: 6, waiting: 60 } as const;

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
