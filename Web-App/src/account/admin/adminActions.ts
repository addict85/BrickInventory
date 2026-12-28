/** Administrator actions on foreign accounts: change and log entry in one transaction. A missing entry would conceal
 * the change, an entry without a change would claim one that never happened. */
import crypto from 'node:crypto';
import {
  accountDisplayName,
  setActiveFlag,
  setAdminFlag,
  endAccesses,
  rememberAdminAction,
  removeAccount,
  revertEmailChange,
} from '../accounts';
import { withAccessEnd, accessTransaction } from '../accesses';
import { duplicateAs, failDomain, notFound } from '../../infra/errorTexts';
import { notifyInBackground, notifyAdminsInBackground } from '../accountNotice';
import { hashPassword, approveLogin } from '../credentials';
import { forgetSessionVersion } from '../session';
import { tokenDigest } from '../deviceAuth';
import { lockTokenAccount } from '../accountLock';
import type { Takeover, TakeoverKind } from '../repository/takeovers';
import type { AccountContext } from '../context';
import type { ResetSideEffects } from '../../mail';

function writeRole(k: AccountContext, actor: number, target: number, wanted: boolean) {
  return withAccessEnd(k, target, async t => {
    const r = await setAdminFlag(t, target, wanted);
    if (r.changed) await rememberAdminAction(t, actor, target, wanted ? 'admin_appointed' : 'admin_revoked');
    return r;
  });
}

export function persistActive(k: AccountContext, actor: number, target: number, wanted: boolean) {
  return withAccessEnd(k, target, async t => {
    const r = await setActiveFlag(t, target, wanted);
    if (r.changed) await rememberAdminAction(t, actor, target, wanted ? 'account_reactivated' : 'account_deactivated');
    return r;
  });
}

export async function setAdminRole(k: AccountContext, actor: number, target: number, wanted: boolean) {
  const effectiveFrom = wanted ? null : await announceTeardown(k, actor, target, 'revoke_role');
  return effectiveFrom
    ? { changed: false, effectiveFrom }
    : { ...(await writeRole(k, actor, target, wanted)), effectiveFrom };
}

/** An active administrator is only deactivated after the deadline; an already deactivated account stays so. */
export async function setActive(k: AccountContext, actor: number, target: number, wanted: boolean) {
  const active = !wanted && (await k.accounts.accountFull(target))?.is_active === true;
  const effectiveFrom = active ? await announceTeardown(k, actor, target, 'deactivate') : null;
  return effectiveFrom
    ? { changed: false, effectiveFrom }
    : { ...(await persistActive(k, actor, target, wanted)), effectiveFrom };
}

/** Deleting a foreign account cannot be undone, so it waits out the deadline for every account: a captured
 * admin session destroys nothing at once, and the owner can still object (login or link in the mail).
 * The own account goes immediately. */
export async function removeAccountByAdmin(
  k: AccountContext,
  target: number,
  actor: number | null,
): Promise<Date | null> {
  const byOther = actor !== null && actor !== target && (await k.accounts.accountExists(target));
  if (byOther) return announce(k, { target_id: target, type: 'delete', initiated_by: actor, password_hash: null });
  await removeAccount(k, target, actor);
  return null;
}

/** The announcing administrator takes back their own announcements (a mistaken deletion); another
 * administrator's announcement stays, so one admin cannot quietly undo another's. */
export async function withdrawAnnouncements(k: AccountContext, actor: number, target: number): Promise<number> {
  const kinds = await accessTransaction(k, async t => {
    const kinds = await t.takeovers.withdrawTakeovers(target, actor);
    for (const type of kinds) await rememberAdminAction(t, actor, target, 'takeover_cancelled', `withdrawn:${type}`);
    return kinds;
  });
  if (kinds.length)
    notifyAdminsInBackground(k, 'admin_takeover_cancelled', {
      account: await accountDisplayName(k, target),
      what: kinds.join(', '),
    });
  return kinds.length;
}

/** 23505 means: another account got the address at the same time. */
export async function unlockRegistration(k: AccountContext, actor: number, target: number): Promise<void> {
  const r = await accessTransaction(k, async t => {
    const r = await t.accounts.activateRegistration(target);
    if (r === 'ok') await rememberAdminAction(t, actor, target, 'account_unlocked');
    return r;
  }).catch(duplicateAs('taken' as const));
  if (r !== 'ok') failDomain('conflict', r === 'taken' ? 'email_taken' : 'account_not_pending');
}

/** A captured administrator session must not immediately take over another account
 * (password, second factor) or remove an administrator account: only after TAKEOVER_HOURS, with a
 * mail and a cancel link to the target; a login of the target or the link cancels the change. */
const TAKEOVER_HOURS = 24;
type AdminRoute = { effectiveFrom: Date | null };
type Teardown = Extract<TakeoverKind, 'deactivate' | 'revoke_role'>;
const isTakeover = (a: TakeoverKind) => a === 'password' || a === 'second_factor';

/** For every account, not only administrators: with the new password the account is someone
 * else's, whatever rights it carries. null: the account does not exist. */
export async function passwordByAdmin(
  k: AccountContext,
  actor: number,
  target: number,
  password: string,
): Promise<AdminRoute | null> {
  if (!(await k.accounts.accountExists(target))) return null;
  const password_hash = await hashPassword(password);
  return {
    effectiveFrom: await announce(k, { target_id: target, type: 'password', initiated_by: actor, password_hash }),
  };
}

export async function factorByAdmin(k: AccountContext, actor: number, target: number): Promise<AdminRoute> {
  if (!(await k.accounts.accountExists(target))) notFound('user_not_found');
  const u: Takeover = { target_id: target, type: 'second_factor', initiated_by: actor, password_hash: null };
  return { effectiveFrom: await announce(k, u) };
}

/** Announce deactivating or revoking the role of an administrator (or one who just was).
 * @returns from when it applies, or null: the target is no administrator, the caller acts immediately. */
async function announceTeardown(
  k: AccountContext,
  actor: number,
  target: number,
  type: Teardown,
): Promise<Date | null> {
  const admin =
    type === 'revoke_role'
      ? (await k.accounts.accountShort(target))?.is_admin === true
      : await k.takeovers.adminOrJustBeen(target, TAKEOVER_HOURS);
  return admin ? announce(k, { target_id: target, type, initiated_by: actor, password_hash: null }) : null;
}

async function announce(k: AccountContext, u: Takeover): Promise<Date> {
  const cancelToken = crypto.randomBytes(32).toString('base64url');
  const until = await accessTransaction(k, async t => {
    const b = await t.takeovers.scheduleTermination(u, TAKEOVER_HOURS, tokenDigest(cancelToken));
    await rememberAdminAction(t, u.initiated_by, u.target_id, 'takeover_announced', u.type);
    return b;
  });
  const details = { actor: await accountDisplayName(k, u.initiated_by), what: u.type, until: until.toISOString() };
  // Only the target gets the link: with it, it cancels, even deactivated and without login.
  notifyInBackground(k, u.target_id, 'takeover_announced', undefined, { ...details, cancelToken });
  notifyAdminsInBackground(k, 'admin_takeover_announced', {
    ...details,
    account: await accountDisplayName(k, u.target_id),
  });
  return until;
}

async function afterTakeover(k: AccountContext, u: Takeover): Promise<void> {
  const [actor, account] = [await accountDisplayName(k, u.initiated_by), await accountDisplayName(k, u.target_id)];
  const pw = u.type === 'password';
  notifyInBackground(k, u.target_id, pw ? 'password_by_admin' : 'second_factor_removed', undefined, { actor });
  notifyAdminsInBackground(k, pw ? 'admin_password_set' : 'admin_factor_removed', { account, actor });
}

async function executeTeardown(k: AccountContext, u: Takeover): Promise<void> {
  const [actor, account] = [await accountDisplayName(k, u.initiated_by), await accountDisplayName(k, u.target_id)];
  if (u.type === 'deactivate') await persistActive(k, u.initiated_by, u.target_id, false);
  else if (u.type === 'revoke_role') await writeRole(k, u.initiated_by, u.target_id, false);
  else await removeAccount(k, u.target_id, u.initiated_by);
  if (u.type !== 'delete')
    notifyInBackground(k, u.target_id, 'admin_action_performed', undefined, { actor, what: u.type });
  notifyAdminsInBackground(k, 'admin_action_received', { account, actor, what: u.type });
}

/** The cleanup run (hourly): due announcements, as long as their administrator still is one. */
export async function runDueTakeovers(k: AccountContext): Promise<number> {
  const { done, teardown } = await withAccessEnd(
    k,
    () => null,
    async t => {
      const { valid } = await t.takeovers.takeDue();
      const done = valid.filter(u => isTakeover(u.type));
      for (const u of done) {
        if (u.password_hash) await t.accounts.setPasswordHash(u.target_id, u.password_hash);
        else await t.factors.disable(u.target_id);
        await endAccesses(t, u.target_id);
        await rememberAdminAction(
          t,
          u.initiated_by,
          u.target_id,
          u.password_hash ? 'password_set' : 'second_factor_removed',
        );
      }
      return { done, teardown: valid.filter(u => !isTakeover(u.type)) };
    },
  );
  for (const u of done) {
    forgetSessionVersion(k, u.target_id);
    await afterTakeover(k, u);
  }
  // Deleting last; a failure (last administrator) does not hold up the others, the run reports it.
  const error: unknown[] = [];
  for (const u of teardown.sort((a, b) => Number(a.type === 'delete') - Number(b.type === 'delete')))
    await executeTeardown(k, u).catch((e: unknown) => error.push(e));
  if (error.length) throw new AggregateError(error, `${error.length} announced admin action(s) failed`);
  return done.length + teardown.length;
}

/** After every login: whoever can log in needs no fresh start by another administrator. */
export async function cancelTakeovers(
  k: AccountContext,
  uid: number,
  route: 'login' | 'link' = 'login',
): Promise<TakeoverKind[]> {
  const kinds = await k.takeovers.abortTakeovers(uid);
  if (!kinds.length) return kinds;
  for (const type of kinds) await rememberAdminAction(k, uid, uid, 'takeover_cancelled', `${route}:${type}`);
  notifyAdminsInBackground(k, 'admin_takeover_cancelled', {
    account: await accountDisplayName(k, uid),
    what: kinds.join(', '),
  });
  return kinds;
}

// The links from mails to the owner, without login: the token is the right.

/** A cancellation applies once, because it deletes the rows. */
export async function cancelTakeoverByLink(k: AccountContext, token: string): Promise<void> {
  const target = token ? await k.takeovers.targetToAbort(tokenDigest(token)) : null;
  if (target === null) failDomain('conflict', 'cancel_link_invalid');
  await cancelTakeovers(k, target, 'link');
}

export async function revertEmailByLink(k: AccountContext, token: string): Promise<void> {
  if (!(await revertEmailChange(k, token))) failDomain('conflict', 'cancel_link_invalid');
}

export function approveLoginByLink(k: AccountContext, token: string): Promise<void> {
  return approveLogin(k, token);
}

/** Whoever changed the password knows it: it becomes unknown to everyone, so only "forgot
 * password" (the owner's mailbox) opens the account again. Main accounts above it and open
 * invitations fall as on a reset: an intruder could have linked themselves to keep reading. */
export async function lockByLink(k: AccountContext, token: string): Promise<void> {
  const uid = await lockTokenAccount(k, token);
  const unknown = await hashPassword(crypto.randomBytes(32).toString('base64url'));
  const resolved = await withAccessEnd(k, uid, async (t): Promise<ResetSideEffects | null> => {
    if (!(await t.accounts.setPasswordHash(uid, unknown))) return null;
    const shares = await endAccesses(t, uid);
    await t.factors.revokePasskeys(uid);
    await t.signIns.forgetDevices(uid);
    const household = await t.household.unlinkForeignAccess(uid);
    const address = await t.accounts.discardPendingAddress(uid);
    await rememberAdminAction(t, uid, uid, 'account_locked');
    return { household: household.mainAccounts, invitations: household.invitations, address, shares };
  });
  if (!resolved) failDomain('conflict', 'cancel_link_invalid');
  k.household.reportHouseholdChange();
  notifyInBackground(k, uid, 'account_locked', undefined, { resolved });
}
