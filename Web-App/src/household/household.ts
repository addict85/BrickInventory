// Here alone: whose data a request sees.
import { Degradations } from '../infra/result';
import { Cache } from '../infra/cache';
import { processEvent } from '../infra/event';
import { lockHouseholdCurrency } from '../../db/txLock';
import type { HouseholdContext } from './context';
import * as repo from './repository/household';
import type { AcquisitionKind } from './repository/household';
import { failDomain } from '../infra/errorTexts';
import { inSystemContext, checkRequester } from '../infra/accountContext';
import {
  HOUSEHOLD_CHANNEL,
  HOUSEHOLD_MAX,
  HOUSEHOLD_TTL_MS,
  INVITE_TTL_MS,
  OPEN_INVITATIONS_MAX,
  asIds,
  invitationHash,
  newCode,
  scopeKind,
  type Scope,
  type ScopeInput,
  type Household,
  type ScopeMode,
  type Writer,
  type Viewer,
} from './rules';
import { DEFAULT_CURRENCY } from '../contract/currencies';

/** Per set of services: the state counts the changes, the dependents (images) listen in. */
const state = (k: HouseholdContext) => k.compartments.slot('householdVersion', () => ({ value: 0 }));
const householdChange = (k: HouseholdContext) =>
  k.compartments.slot('householdChange', () => {
    const e = processEvent('householdChange', HOUSEHOLD_CHANNEL);
    e.listen(() => {
      state(k).value++;
    });
    return e;
  });

/** Callback instead of import: areas that need the household would otherwise form a cycle. */
export function onHouseholdChange(k: HouseholdContext, empty: () => void): () => void {
  return householdChange(k).listen(empty);
}

/** Web and jobs each keep their own memories; what one changes, the other clears through this. */
export function listenOnChanges(k: HouseholdContext): () => void {
  return householdChange(k).connect(k.db.notification);
}

/** Per access (two databases, same account IDs); none within a transaction, otherwise a never-valid state would remain after ROLLBACK. */
function memory(k: HouseholdContext): Cache<number, Household> {
  if (k.db.inTransaction())
    return new Cache<number, Household>(HOUSEHOLD_MAX, { ms: HOUSEHOLD_TTL_MS, now: () => k.clock.now() });
  const now = state(k).value;
  const g = k.compartments.slot('household', () => ({
    state: now,
    store: new Cache<number, Household>(HOUSEHOLD_MAX, { ms: HOUSEHOLD_TTL_MS, now: () => k.clock.now() }),
  }));
  if (g.state !== now) {
    g.state = now;
    g.store = new Cache<number, Household>(HOUSEHOLD_MAX, { ms: HOUSEHOLD_TTL_MS, now: () => k.clock.now() });
  }
  return g.store;
}

/** Here immediately, elsewhere after the COMMIT; a lost signal is healed by the memory's expiry. */
export function reportHouseholdChange(k: HouseholdContext): void {
  void householdChange(k).report(k.db.notification);
}

/** Only the direct sub-accounts: every account in scope has itself agreed to an
 * invitation of THIS account. A sub-account only sees itself —
 * the main account is not a shared pot but a view. */
const children = (k: HouseholdContext, id: number) => repo.subAccounts(k.db, id);

/** Whoever asks is the row security's account (checkRequester); others via the system frame.
 * @internal only tests read it */
export async function householdOf(k: HouseholdContext, uid: number): Promise<Household> {
  const id = parseInt(String(uid), 10);
  checkRequester(id);
  const store = memory(k);
  const hits = store.get(id);
  // Return copies: a caller that modifies the list would otherwise modify
  // the remembered state of all following requests.
  if (hits) return { ...hits, memberIds: [...hits.memberIds], parentIds: [...hits.parentIds] };

  const { subs: bottom, parents } = await repo.linksOf(k.db, id);
  const household: Household = { memberIds: [id, ...bottom], isMain: bottom.length > 0, parentIds: parents };
  store.set(id, household);
  return { ...household, memberIds: [...household.memberIds], parentIds: [...household.parentIds] };
}

/** Freshly queried, not from memory: after unlinking, no former parent account
 * may keep writing for minutes.
 * @internal only tests read it */
export async function mayWriteFor(k: HouseholdContext, actorId: number, ownerId: number): Promise<boolean> {
  const actor = parseInt(String(actorId), 10);
  const owner = parseInt(String(ownerId), 10);
  checkRequester(actor);
  if (actor === owner) return true;
  return repo.isLinked(k.db, actor, owner);
}

/** Fresh, for the same reason as mayWriteFor. */
export async function writeScope(k: HouseholdContext, uid: number): Promise<number[]> {
  const id = parseInt(String(uid), 10);
  checkRequester(id);
  return [id, ...(await children(k, id))];
}

/** `tiefe` stays in the field for older app versions (0 = own, 1 = sub-account). */
export async function householdMembers(k: HouseholdContext, uid: number) {
  const h = await householdOf(k, uid);
  const self = parseInt(String(uid), 10);
  const rows = await repo.accountNames(k.db, k.readContract, h.memberIds);
  return h.memberIds
    .map(id => rows.find(r => r.id === id))
    .filter((r): r is repo.AccountName => !!r)
    .map(r => ({ id: r.id, username: r.username, is_self: r.id === self, depth: r.id === self ? 0 : 1 }));
}

/** Expired and used codes are disposed of along the way; that keeps the table
 * small by itself. */
export async function createInvitation(k: HouseholdContext, uid: number) {
  const id = parseInt(String(uid), 10);
  // Every account may invite, even a sub-account: an intermediate account is parent
  // AND child.
  await k.repository.cleanUpInvitations();
  // Every open invitation is an access to the household; nobody needs arbitrarily many.
  if ((await repo.openInvitations(k.db, id)) >= OPEN_INVITATIONS_MAX)
    failDomain('conflict', 'too_many_invites', { n: OPEN_INVITATIONS_MAX });

  const code = newCode();
  await repo.insertInvitation(k.db, invitationHash(code), id, new Date(k.clock.now() + INVITE_TTL_MS));
  return { code, expires_in: INVITE_TTL_MS / 1000 };
}

/** Who invites, before anyone agrees with the password; only whoever has the code learns the name. */
export async function checkInvitation(k: HouseholdContext, uid: number, code: string) {
  if (typeof code !== 'string' || code.trim().length < 8) failDomain('conflict', 'invite_code_invalid');
  const subId = parseInt(String(uid), 10);
  const mainId = await k.repository.inviterByCode(invitationHash(code));
  if (mainId === null) failDomain('conflict', 'invite_code_expired');
  if (mainId === subId) failDomain('conflict', 'account_with_itself');
  if (await repo.isLinked(k.db, mainId, subId)) failDomain('conflict', 'account_already_linked');
  if (await repo.isLinked(k.db, subId, mainId)) failDomain('conflict', 'link_creates_cycle');
  return { inviter: { id: mainId, username: (await k.repository.inviterName(mainId)) || String(mainId) } };
}

/** A refusal of sys_household_link as the code the apps already know from the checks before the lock. */
const LINK_REFUSALS = {
  no_invite: 'invite_code_expired',
  already_linked: 'account_already_linked',
  cycle: 'link_creates_cycle',
} as const satisfies Record<Exclude<repo.LinkOutcome, 'linked'>, string>;

// One transaction claims the code and writes the link: a refusal rolls the claim back, and a second
// join with the same code finds it used. Used, expired and unknown codes answer alike.
export async function redeemInvitation(k: HouseholdContext, uid: number, code: string) {
  const subId = parseInt(String(uid), 10);
  if (typeof code !== 'string' || code.length < 8) failDomain('conflict', 'invite_code_invalid');
  const th = invitationHash(code);

  const inviter = await k.repository.inviterByCode(th);
  if (inviter === null) failDomain('conflict', 'invite_code_expired');
  if (inviter === subId) failDomain('conflict', 'account_with_itself');
  // Early answers without the lock; the link re-checks both under it.
  const [alreadyThere, reverse] = await Promise.all([
    k.repository.isLinked(inviter, subId),
    k.repository.isLinked(subId, inviter),
  ]);
  if (alreadyThere) failDomain('conflict', 'account_already_linked');
  // Linked mutually there would be no sub-account any more, only two main accounts
  // that may write for each other.
  if (reverse) failDomain('conflict', 'link_creates_cycle');

  // Two currencies would yield a sum whose error cannot be seen. Under the same lock as a currency
  // change, so that nothing slips in between. In the system frame, because the main account is not
  // (yet) in the redeemer's scope.
  const mainId = await inSystemContext('household join', () =>
    k.transact(async t => {
      await lockHouseholdCurrency(t.db);
      const main = await t.repository.claimInvitation(th, subId);
      if (main !== inviter) return failDomain('conflict', 'invite_code_expired');
      const [curMain, curSub] = await Promise.all([
        t.settings.foreignUserValue(main, 'currency'),
        t.settings.foreignUserValue(subId, 'currency'),
      ]);
      const [cm, cs] = [curMain ?? DEFAULT_CURRENCY, curSub ?? DEFAULT_CURRENCY];
      if (cm !== cs) failDomain('conflict', 'currency_mismatch', { main: cm, sub: cs });
      // The checks above ran without the lock; only this answer decides, and a refusal rolls the claim back.
      const outcome = await t.repository.link(th, main, subId);
      if (outcome !== 'linked') failDomain('conflict', LINK_REFUSALS[outcome]);
      return main;
    }),
  );
  reportHouseholdChange(k);
  // The link already exists; if only the name is missing, the response carries the ID and says so.
  const degradations = new Degradations();
  const name = await degradations.orElse('account-name', k.repository.accountName(mainId), null);
  return { linked_to: { id: mainId, username: name || String(mainId) }, ...degradations.detail() };
}

/** Allowed from BOTH sides. Without `subUserId` and `mainUserId` the account
 * unlinks from all — that is how an older app with only one parent account behaves. */
export async function unlinkAccounts(
  k: HouseholdContext,
  uid: number,
  subUserId?: number | null,
  mainUserId?: number | null,
) {
  const id = parseInt(String(uid), 10);
  const assigned = (v: unknown) => v != null && String(v) !== '';
  const removed = assigned(subUserId)
    ? await repo.separate(k.db, id, parseInt(String(subUserId), 10))
    : assigned(mainUserId)
      ? await repo.separate(k.db, parseInt(String(mainUserId), 10), id)
      : await repo.separate(k.db, null, id);
  reportHouseholdChange(k);
  return { removed };
}

/** A main account above `uid` sees and changes its inventory; the opposite direction only gives `uid`
 * insight and stays. @returns the unlinked main accounts and the discarded invitations */
export async function unlinkForeignAccess(k: HouseholdContext, uid: number) {
  const r = await k.repository.resolveSubAccountAndInvitations(parseInt(String(uid), 10));
  if (r.mainAccounts.length || r.invitations) reportHouseholdChange(k);
  return r;
}

export async function discardSeparated(k: HouseholdContext, uid: number, subUserId: number) {
  return {
    removed: await repo.deleteSeparatedHint(k.db, parseInt(String(uid), 10), parseInt(String(subUserId), 10)),
  };
}

export async function householdStatus(k: HouseholdContext, uid: number) {
  const id = parseInt(String(uid), 10);
  const h = await householdOf(k, id);
  const members = await householdMembers(k, id);
  const degradations = new Degradations();
  const [parents, openInvites, currency, separated] = await Promise.all([
    k.repository.accountNames(h.parentIds, 'username'),
    degradations.orElse('invitations', k.repository.openInvitations(id), 0),
    k.settings.userValue(id, 'currency', DEFAULT_CURRENCY),
    k.repository.separateChains(id),
  ]);
  const parentList = parents;
  return {
    is_main: h.isMain,
    is_sub: parentList.length > 0,
    currency,
    parents: parentList,
    // Older app versions only know one parent account.
    linked_to: parentList[0] ?? null,
    sub_accounts: members.filter(m => !m.is_self),
    view: members,
    open_invites: openInvites,
    former_links: separated,
    ...degradations.detail(),
  };
}

export async function scopeIds(k: HouseholdContext, uid: number, mode: ScopeMode = 'all'): Promise<number[]> {
  const h = await householdOf(k, uid);
  const id = parseInt(String(uid), 10);
  // Without sub-accounts 'subs' would be an empty view without a recognizable reason.
  if (!h.isMain) return h.memberIds;
  if (mode === 'own') return [id];
  if (mode === 'subs') return h.memberIds.filter(m => m !== id);
  if (typeof mode === 'number') {
    // ONLY this account, without its sub-accounts: whoever picks "child" wants to see
    // the child's collection, not including grandchildren.
    return h.memberIds.includes(mode) ? [mode] : h.memberIds;
  }
  return h.memberIds;
}

/** IDs only come from inside (jobs, other services); from outside comes a view. */
export async function scopeFrom(k: HouseholdContext, v: Viewer | ScopeInput): Promise<Scope> {
  return typeof v === 'object' && !Array.isArray(v) ? scopeIds(k, v.user, scopeKind(v.accounts)) : asIds(v);
}

export async function writeScopeFrom(k: HouseholdContext, v: Writer | number[]): Promise<number[]> {
  return Array.isArray(v) ? v : writeScope(k, v.writer);
}

/** Main accounts see the files of their sub-accounts, not the other way round. Freshly
 * asked like mayWriteFor: an unlinked sub-account should not stay readable until
 * the memory expires in case the notification fails to arrive. */
export async function seesAccount(k: HouseholdContext, userRow: number, owner: number): Promise<boolean> {
  checkRequester(userRow);
  return owner === userRow || repo.isLinked(k.db, userRow, owner);
}

/** For whom writing happens; without the right 403 with the route's code. */
export async function writeTarget(
  k: HouseholdContext,
  userRow: number,
  wish: unknown,
  refusal: 'no_write_access' | 'no_account_access' = 'no_write_access',
): Promise<number> {
  const target = await writeTargetOrNull(k, userRow, wish);
  if (target === null) failDomain('forbidden', refusal);
  return target;
}

/** Checks the DIRECTION (main for sub-account), not just membership.
 * @returns the target ID, or null if not allowed (caller answers 403) */
export async function writeTargetOrNull(
  k: HouseholdContext,
  actorId: number,
  requested: unknown,
): Promise<number | null> {
  if (requested === undefined || requested === null || requested === '') return actorId;
  const target = parseInt(String(requested), 10);
  if (!Number.isFinite(target)) return null;
  return (await mayWriteFor(k, actorId, target)) ? target : null;
}

/** The owner comes from the row, not the request. A foreign row answers like a missing one, or 403 next
 * to 404 would reveal taken IDs.
 * @throws 404 purchase_price_not_found if the row is missing or not writable */
export async function moveSource(
  k: HouseholdContext,
  actorId: number,
  kind: AcquisitionKind,
  acqId: number,
): Promise<number> {
  const owner = await repo.entryOwner(k.db, k.readContract, kind, acqId);
  if (owner === null || !(await mayWriteFor(k, actorId, owner))) failDomain('not_found', 'purchase_price_not_found');
  return owner;
}

/** The accounts a row belongs to, as badges; only in a household, alone they would say nothing. */
export type WithOwners<R> = R & { owners?: { id: number; username: string }[] };

/** A row names its accounts as `owner_ids` (one row for several) or as `user_id`; both forms here, so that
 * name resolution exists only once. */
export async function attachOwners<
  R extends { user_id?: number | string | null; owner_ids?: readonly (number | string)[] | null },
>(k: HouseholdContext, uids: number[], rows: R[]): Promise<WithOwners<R>[]> {
  if (uids.length < 2 || !rows.length) return rows;
  const owners = await repo.userNames(k.db, k.readContract, uids);
  const nameById = new Map<number, string>(owners.map(u => [parseInt(String(u.id), 10), u.username]));
  const badge = (id: number | string) => {
    const n = parseInt(String(id), 10);
    return { id: n, username: nameById.get(n) || String(n) };
  };
  return rows.map(r => {
    // array_agg returns NULL if the FILTER excludes everything — then an
    // EMPTY badge list, not none.
    if ('owner_ids' in r) return { ...r, owners: (r.owner_ids ?? []).map(badge) };
    if (r.user_id != null) return { ...r, owners: [badge(r.user_id)] };
    return r;
  });
}
