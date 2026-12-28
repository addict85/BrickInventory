/** Precomputed, because the live query over all of a household's set parts takes seconds. */
import { checkFallbackInTransaction, reportError } from '../infra/error';
import { guestReading, inSystemContext, rowsContext } from '../infra/accountContext';
import * as repo from './repository/summary';
import type { PartsContext } from './context';

/** @param o.wait waits for a rebuild that holds the account's lock instead of giving way to it
 * @internal only tests read it */
export async function rebuildSummary(
  k: PartsContext,
  userId: number,
  version?: { v: number },
  o: { wait?: boolean } = {},
): Promise<void> {
  await k.transact(async t => {
    // Lock via the database: the job process and an import's rebuildNow may meet.
    if (o.wait) await repo.waitForAccount(t.db, userId);
    else if (!(await repo.lockAccount(t.db, userId))) return;
    const state = version ?? (await t.summary.rawState(userId));
    await repo.rebuildAll(t.db, userId, state.v);
  });
}

/** The job's step: a second job queued while the first ran finds the summary current and stops. */
export async function rebuildSummaryJob(k: PartsContext, userId: number): Promise<void> {
  const s = await k.summary.summaryState(userId);
  if (s.built === s.v) return;
  await rebuildSummary(k, userId, s);
}

/** Per access: the follow-up belongs to the database it runs in. */
const processState = (k: PartsContext) =>
  k.compartments.slot('partsSummary', () => ({
    followUp: null as ReturnType<typeof runCatalogFollowUp> | null,
  }));

/** A rebuild takes seconds: the request files a job (one waiting per account) and answers from what is
 * there. A share's guest only reads: the live query answers him, the owner's next visit files the job. */
async function requestRebuild(k: PartsContext, userId: number): Promise<void> {
  if (guestReading()) return;
  await k.jobQueue.enqueueOwn('parts_summary', { user_id: userId }, { userId, key: `parts_summary:${userId}` });
}

export async function summaryFresh(
  k: PartsContext,
  userId: number | number[],
  opts?: { strict?: boolean },
): Promise<boolean> {
  // The household view is fresh only if it is for EVERY account involved; one after the other,
  // because inside the request's transaction they share a connection.
  const ids = Array.isArray(userId) ? userId : [userId];
  if (ids.length > 1) {
    let all = true;
    for (const id of ids) all = (await summaryFresh(k, id, opts)) && all;
    return all;
  }
  const id = ids[0] ?? 0;
  try {
    const s = await k.summary.summaryState(id);
    const catalogCaughtUp = !s.openCatalog || (await catalogFollowUpOnce(k, id)) !== null;
    if (s.built === s.v && catalogCaughtUp) return true;

    await requestRebuild(k, id);

    // strict: only a CURRENT state counts, so stats agree everywhere.
    if (opts?.strict) return false;

    // Stale numbers are better than a three-second wait; if there is no state
    // at all yet, the caller must query live.
    return s.built !== null;
  } catch (e) {
    // false means "not fresh": the caller queries live, slower but never wrong. Inside a transaction
    // a database error has spoiled it; that one propagates.
    checkFallbackInTransaction('parts-summary:fresh', e);
    reportError('parts-summary:fresh', e);
    return false;
  }
}

/** One follow-up per access: a household's accounts ask at the same time. A request files it
 * as a job, because the web system role can't reach other accounts' stock; until then, stale BL numbers. */
async function catalogFollowUpOnce(k: PartsContext, userId: number) {
  if (guestReading()) return null;
  // Inside a transaction the follow-up's system frame would need a second connection: a job, too.
  if (rowsContext().web || k.db.inTransaction()) {
    // A request reads in its own transaction (readTogether), where no system frame can open: it files the
    // job as its account's, which row security allows. The follow-up itself still runs for all accounts.
    if (rowsContext().system) await k.jobQueue.enqueue('catalog_followup', {}, { key: 'catalog_followup' });
    else await k.jobQueue.enqueueOwn('catalog_followup', {}, { userId, key: 'catalog_followup' });
    return { accounts: 0, groups: 0 };
  }
  const row = processState(k);
  row.followUp ??= runCatalogFollowUp(k).finally(() => {
    row.followUp = null;
  });
  return row.followUp;
}

const CATALOG_INDIVIDUAL_UP_TO = 5000;

/** Groups with a changed BL number, before and after. Runs in system scope: the queue
 * is global, whoever drains it follows up for all accounts. @returns null if another run is already catching up */
export function runCatalogFollowUp(k: PartsContext): Promise<{ accounts: number; groups: number } | null> {
  return inSystemContext('catalog-follow-up', () => runCatalogFollowUpInScope(k));
}

async function runCatalogFollowUpInScope(k: PartsContext): Promise<{ accounts: number; groups: number } | null> {
  return k.transact(async t => {
    if (!(await repo.lockCatalogFollowUp(t.db))) return null;
    const numbers = await repo.pendingNumbers(t.db);
    if (!numbers.length) return { accounts: 0, groups: 0 };
    if (numbers.length > CATALOG_INDIVIDUAL_UP_TO) return { accounts: await repo.discardAllStates(t.db), groups: -1 };
    const affected = await repo.affectedGroups(t.db, numbers);
    const perAccount = new Map<number, string[]>();
    for (const b of affected) perAccount.set(b.user_id, [...(perAccount.get(b.user_id) ?? []), b.part_key]);
    for (const [uid, groups] of perAccount) {
      // An in-progress rebuild is waited out so it doesn't overwrite with a stale catalog.
      await repo.waitForAccount(t.db, uid);
      await repo.rebuildGroups(t.db, uid, groups);
    }
    return { accounts: perAccount.size, groups: affected.length };
  });
}

/** For call sites that need guaranteed current numbers right after (end of a CSV import). A running
 * rebuild may have read the stock before the caller's last write: the lock waits it out, then this one
 * builds from the state as it is now.
 * @internal only tests read it */
export async function rebuildNow(k: PartsContext, userId: number): Promise<void> {
  await rebuildSummary(k, userId, undefined, { wait: true });
}
