import type { DbInterface } from '../../db/database';
import { currentAccount } from '../infra/accountContext';
import * as repo from './repository/apiQuota';
import type { ExternalSourcesContext } from './context';
import { parseGlobal } from '../settings';

export type ApiName = 'bricklink' | 'rebrickable' | 'brickset' | 'brickowl';

/** @internal only tests read it */
export const REBRICKABLE_DEFAULT_DAILY = parseGlobal('api_limit_rebrickable', null);

/** Per account (except admins): otherwise a sub-account would use up
 * everyone's quota. */
const SHARE_PER_ACCOUNT = 0.25;

/** All non-admins together; the other half stays with the admins and the
 * background. Counted in the row `account = -1`. */
const SHARE_ALL_ACCOUNTS = 0.5;
const ALL_ACCOUNTS = -1;

const today = (k: ExternalSourcesContext) => k.clock.date().toISOString().slice(0, 10);

export async function sourceLimit(k: ExternalSourcesContext, apiName: ApiName): Promise<number> {
  return k.settings.globalSetting(`api_limit_${apiName}`);
}

const limitPerAccount = (limit: number) => Math.max(1, Math.ceil(limit * SHARE_PER_ACCOUNT));
const limitAllAccounts = (limit: number) => Math.max(1, Math.ceil(limit * SHARE_ALL_ACCOUNTS));

/** Atomic: the upsert only increments below the limit, and if the account's limit
 * fails, the total count falls back as well. */
export async function checkAndCountQuota(k: ExternalSourcesContext, apiName: ApiName, _default?: number) {
  const limit = await sourceLimit(k, apiName);
  const day = today(k);
  const account = currentAccount();
  const count = async (tx: DbInterface, id: number, limit: number): Promise<number | null> => {
    const row = await repo.countApiCall(tx, day, apiName, id, limit);
    return row ? Number(row.count) : null;
  };
  if (limit <= 0) return { allowed: false, count: 0, limit, remaining: 0 };
  return k
    .transact(async t => {
      const total = await count(t.db, 0, limit);
      if (total === null) return { allowed: false, count: limit, limit, remaining: 0 };
      if (account && !account.admin) {
        const all = await count(t.db, ALL_ACCOUNTS, limitAllAccounts(limit));
        const own = all === null ? null : await count(t.db, account.id, limitPerAccount(limit));
        if (own === null) throw Object.assign(new Error('quota_per_account'), { accountFull: true });
      }
      return { allowed: true, count: total, limit, remaining: limit - total };
    })
    .catch((e: { accountFull?: boolean }) => {
      if (e?.accountFull) return { allowed: false, count: 0, limit, remaining: 0, perAccount: true };
      throw e;
    });
}

export async function quotaOverview(k: ExternalSourcesContext, apiName: ApiName) {
  const day = today(k);
  const [row, limit] = await Promise.all([k.apiQuota.callsToday(day, apiName), sourceLimit(k, apiName)]);
  const count = Number(row?.count || 0);
  return { count, limit, remaining: Math.max(0, limit - count), date: day };
}

/** Does NOT count: the callers ask beforehand so that an exhausted quota
 * is reported as such instead of as a fetch error. */
export async function quotaFree(k: ExternalSourcesContext, apiName: ApiName) {
  const s = await quotaOverview(k, apiName);
  const account = currentAccount();
  if (!account || account.admin || s.remaining <= 0) return { allowed: s.remaining > 0, limit: s.limit };
  const row = await k.apiQuota.callsPerAccount(s.date, apiName, account.id, ALL_ACCOUNTS);
  const state = (k: number) => Number(row.find(r => Number(r.account_id) === k)?.count || 0);
  return {
    allowed: state(account.id) < limitPerAccount(s.limit) && state(ALL_ACCOUNTS) < limitAllAccounts(s.limit),
    limit: s.limit,
  };
}

export async function resetQuota(k: ExternalSourcesContext, apiName: ApiName): Promise<void> {
  await k.apiQuota.resetApiCounter(today(k), apiName);
}
