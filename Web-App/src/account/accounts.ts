/** Every path that changes a password ends all accesses afterwards — in one place, so no path forgets the step. */
import { log } from '../infra/log';
import { hashPassword } from './passwordHash';
import * as repo from './repository/accounts';
import { emptyTokenCache, tokenDigest, revokeAllTokens } from './deviceAuth';
import { withAccessEnd, endAllSessions, accessTransaction } from './accessEnd';
import { emailValid } from '../infra/validate';
import { removeStartPassword } from './startPassword';
import { rememberAdminAction } from './adminLog';
import { asDuplicate, failDomain, notFound } from '../infra/errorTexts';
import type { ResetSideEffects } from '../mail';
import { hintInBackground } from './accountNotice';
import { deleteDailyLimit } from './loginLimiter';
import type { AccountContext } from './context';
import { passkeyOnlyActive } from './passkeyOnly';
import type { TakeoverKind } from './repository/takeovers';

/** Only report, change nothing: only the owner knows which address was meant. */
export async function reportInvalidAddresses(k: AccountContext): Promise<number[]> {
  const ids = (await k.accounts.allAddresses()).filter(row => !emailValid(row.email)).map(row => row.id);
  if (ids.length)
    log.warn(
      `⚠️  [account] ${ids.length} account(s) with an email address that is not a single plain address ` +
        `(IDs ${ids.join(', ')}). No mail goes to them; enter the address again in the account or delete it (UPGRADE.md).`,
    );
  return ids;
}

/** An address from the legacy stock that was never confirmed no longer counts; the owner must know. */
export async function reportPendingAddresses(k: AccountContext): Promise<number[]> {
  const ids = await k.accounts.pendingWithoutLink();
  if (ids.length)
    log.warn(
      `⚠️  [account] ${ids.length} account(s) with a never confirmed address (IDs ${ids.join(', ')}). ` +
        'It counts only once confirmed; enter it again in the profile to receive the link (UPGRADE.md).',
    );
  return ids;
}

export async function accountsList(k: AccountContext) {
  const accounts = await k.accounts.allAccounts();
  const withFactor = await k.factors.activeAmong(accounts.map(row => row.id));
  // Announced changes to administrators (24 h): the other administrators should see them, not only by mail.
  const announced = new Map<number, { type: TakeoverKind; effective_at: string }[]>();
  for (const a of await k.takeovers.announced())
    announced.set(a.target_id, [
      ...(announced.get(a.target_id) ?? []),
      { type: a.type, effective_at: new Date(a.effective_at).toISOString() },
    ]);
  return accounts.map(row => ({
    ...row,
    second_factor: withFactor.has(row.id),
    announced: announced.get(row.id) ?? [],
  }));
}

export async function profile(k: AccountContext, id: number) {
  return k.accounts.profileRow(id);
}

export function accountSummary(k: AccountContext, id: number) {
  return k.accounts.accountShort(id);
}

export function accountDetail(k: AccountContext, id: number) {
  return k.accounts.accountFull(id);
}

export function accountExists(k: AccountContext, id: number): Promise<boolean> {
  return k.accounts.accountExists(id);
}

/** For notices to administrators: a just deleted account is at least named by its id. */
export async function accountDisplayName(k: AccountContext, id: number): Promise<string> {
  return (await k.accounts.accountShort(id))?.username ?? String(id);
}

/** The password alone does not carry administrator rights; a passkey does not replace TOTP here. With
 * REQUIRE_SECOND_FACTOR=all every account needs a factor; there „Nur Passkey“ counts, since then no
 * password alone opens the account either. */
export async function openFactorRequired(k: AccountContext, uid: number, admin: boolean): Promise<boolean> {
  if (await k.factors.isActive(uid)) return false;
  if (admin) return true;
  return k.config.requireSecondFactor === 'all' && !(await passkeyOnlyActive(k, uid));
}

/** The stored choice and whether it applies now (it needs a passkey). */
export async function passkeyOnlyState(k: AccountContext, uid: number) {
  return {
    passkey_only: await k.accesses.passkeyOnlyChoice(uid),
    passkey_only_active: await passkeyOnlyActive(k, uid),
  };
}

/** Switching it on needs a passkey, or the account would lock itself out at once. */
export async function setPasskeyOnly(k: AccountContext, uid: number, on: boolean): Promise<void> {
  if (on && !(await k.factors.hasPasskeys(uid))) failDomain('conflict', 'passkey_only_needs_passkey');
  await k.accesses.setPasskeyOnly(uid, on);
}

/** The setup step "account": one exists, and an administrator has replaced the start password. */
export async function accountConfigured(k: AccountContext, admin: boolean): Promise<boolean> {
  const s = await k.setup.accountsStatus();
  return s.existing && (!admin || !s.start_password);
}

export function passwordSwitchDue(k: AccountContext, id: number): Promise<boolean> {
  return k.accounts.mustChangePassword(id);
}

const hashOf = (password: string) => hashPassword(password);

/** Shares go too: a reader an intruder invited would otherwise outlive the lock or the new password.
 * @returns how many active shares ended */
export async function endAccesses(k: AccountContext, uid: number): Promise<number> {
  await revokeAllTokens(k, uid);
  await endAllSessions(k, uid);
  return k.foreignAccesses.endShares(uid);
}

async function startPasswordDone(k: AccountContext, uid: number): Promise<void> {
  if ((await k.accounts.accountShort(uid))?.is_admin) removeStartPassword();
}

/** The token just used falls too. Passkeys only on request: whoever merely
 * renews the password should not have to set up their devices again. */
export async function changeOwnPassword(
  k: AccountContext,
  uid: number,
  password: string,
  o: { revokePasskeys?: boolean } = {},
): Promise<void> {
  const hash = await hashOf(password);
  await withAccessEnd(k, uid, async t => {
    await t.accounts.setOwnPassword(uid, hash);
    await endAccesses(t, uid);
    if (o.revokePasskeys) await t.factors.revokePasskeys(uid);
  });
  await startPasswordDone(k, uid);
}

/** The link carries the token in plaintext; only its hash is stored. */
export function setPasswordPerLink(k: AccountContext, token: string, password: string): Promise<number | null> {
  return setPasswordBack(k, tokenDigest(token), password);
}

/** Here one wants to get rid of an intruder: passkeys, main accounts above this account, open
 * invitations and an address change fall too (not on a normal change: that is triggered by the
 * signed-in owner). @returns the account, or null if the link is already used or expired */
export async function setPasswordBack(k: AccountContext, tokenHash: string, password: string): Promise<number | null> {
  const hash = await hashOf(password);
  const r = await withAccessEnd(
    k,
    (e: { uid: number; resolved: ResetSideEffects } | null) => e?.uid ?? null,
    async t => {
      const uid = (await t.accounts.resetSetPasswordAfter(tokenHash, hash))?.id;
      if (!uid) return null;
      const shares = await endAccesses(t, uid);
      await t.factors.revokePasskeys(uid);
      const household = await t.household.unlinkForeignAccess(uid);
      const address = await t.accounts.discardPendingAddress(uid);
      await deleteDailyLimit(t, uid);
      return {
        uid,
        resolved: { household: household.mainAccounts, invitations: household.invitations, address, shares },
      };
    },
  );
  if (!r) return null;
  k.household.reportHouseholdChange();
  await startPasswordDone(k, r.uid);
  hintInBackground(k, r.uid, 'password_reset', undefined, { resolved: r.resolved });
  return r.uid;
}

/** The same computing time as register(): otherwise the response time would reveal a taken address. */
export async function computeHowRegistration(password: string): Promise<void> {
  await hashOf(password);
}

/** Longer than any confirmation link is valid; after that name and address are free again. */
const REGISTRATION_DEADLINE_DAYS = 7;
export function cleanOpenRegistrationsOn(k: AccountContext): Promise<number> {
  return accessTransaction(k, t => t.accounts.deleteOpenRegistrations(REGISTRATION_DEADLINE_DAYS));
}

/** Account and log entry in one transaction: an account without an entry would conceal who created it. Hashing happens
 * before, so bcrypt holds no connection. @returns the new id, or null if the name is taken */
export async function addAccount(
  k: AccountContext,
  admin: number,
  username: string,
  password: string,
  asAdmin: boolean,
): Promise<number | null> {
  const hash = await hashOf(password);
  return accessTransaction(k, async t => {
    // Also against the addresses: the login searches both columns.
    if (await t.accounts.nameTaken(username, 0)) return null;
    const fresh = await t.accounts.addAccountOne(username, hash, asAdmin);
    if (fresh === null) return null;
    await rememberAdminAction(t, admin, fresh, 'account_created');
    if (asAdmin) await rememberAdminAction(t, admin, fresh, 'admin_appointed');
    return fresh;
  }).catch(asDuplicate('username_taken'));
}

export async function register(
  k: AccountContext,
  d: {
    username: string;
    email: string;
    first_name?: string | null | undefined;
    last_name?: string | null | undefined;
    password: string;
    tokenHash: string;
    until: Date;
  },
): Promise<number | null> {
  return k.accounts.registerAccount({
    username: d.username,
    email: d.email,
    first_name: d.first_name,
    last_name: d.last_name,
    hash: await hashOf(d.password),
    tokenHash: d.tokenHash,
    until: d.until,
  });
}

/** Lock first, then delete accesses (the token query checks is_active). Sessions
 * fall through the session version, even a row written again. */
export async function setActiveFlag(k: AccountContext, uid: number, expected: boolean): Promise<{ changed: boolean }> {
  const r = await accessTransaction(k, t => t.accounts.writeActive(uid, expected));
  if (!r) notFound('user_not_found');
  if (r === repo.LAST_ADMIN) failDomain('conflict', 'last_admin');
  if (!expected) await endAccesses(k, uid);
  return { changed: r.before !== expected };
}

/** If the role changes, the browser sessions end: they carry the role since login. The token cache is only cleared —
 * the app should see the new role, not be signed out. */
export async function setAdminFlag(k: AccountContext, uid: number, expected: boolean): Promise<{ changed: boolean }> {
  const before = await accessTransaction(k, t => t.accounts.setAdmin(uid, expected));
  if (!before) notFound('user_not_found');
  if (before === repo.LAST_ADMIN) failDomain('conflict', 'last_admin');
  const changed = before.before !== expected;
  if (changed) {
    await endAllSessions(k, uid);
    emptyTokenCache(k);
  }
  return { changed };
}
