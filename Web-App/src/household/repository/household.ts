import type { DbInterface, Hit } from '../../../db/database';
import type { HouseholdReadContract } from '../readContract';

const number = (v: number | string) => parseInt(String(v), 10);

export async function subAccounts(db: DbInterface, id: number): Promise<number[]> {
  const rows = await db.all<{ sub_user_id: number | string }>(
    'SELECT sub_user_id FROM account_links WHERE main_user_id = $1 ORDER BY sub_user_id',
    [id],
  );
  return rows.map(r => number(r.sub_user_id));
}

export async function parentAccounts(db: DbInterface, id: number): Promise<number[]> {
  const rows = await db.all<{ main_user_id: number | string }>(
    'SELECT main_user_id FROM account_links WHERE sub_user_id = $1 ORDER BY main_user_id',
    [id],
  );
  return rows.map(r => number(r.main_user_id));
}

/** Sub-accounts and main accounts of `id` in one query: a request asks for both. */
export async function linksOf(db: DbInterface, id: number): Promise<{ subs: number[]; parents: number[] }> {
  const r = await db.get<{ subs: Array<number | string>; parents: Array<number | string> }>(
    `SELECT COALESCE(array_agg(sub_user_id ORDER BY sub_user_id) FILTER (WHERE main_user_id = $1), '{}') AS subs,
            COALESCE(array_agg(main_user_id ORDER BY main_user_id) FILTER (WHERE sub_user_id = $1), '{}') AS parents
       FROM account_links WHERE main_user_id = $1 OR sub_user_id = $1`,
    [id],
  );
  return { subs: (r?.subs ?? []).map(number), parents: (r?.parents ?? []).map(number) };
}

export async function isLinked(db: DbInterface, main: number, sub: number, d: DbInterface = db): Promise<boolean> {
  return !!(await d.get<Hit>('SELECT 1 FROM account_links WHERE main_user_id = $1 AND sub_user_id = $2', [main, sub]));
}

export interface AccountName {
  id: number;
  username: string;
}

export async function accountNames(
  db: DbInterface,
  l: HouseholdReadContract,
  ids: number[],
  order: 'id' | 'username' = 'id',
): Promise<AccountName[]> {
  const rows = await db.all<{ id: number | string; username: string }>(
    `SELECT id, username FROM ${l.ACCOUNTS} k WHERE id = ANY($1) ORDER BY ${order === 'id' ? 'id' : 'username'}`,
    [ids],
  );
  return rows.map(r => ({ id: number(r.id), username: r.username }));
}

export async function accountName(db: DbInterface, l: HouseholdReadContract, id: number): Promise<string | null> {
  const r = await db.get<{ username: string }>(`SELECT username FROM ${l.ACCOUNTS} k WHERE id = $1`, [id]);
  return r?.username ?? null;
}

/** Before joining, the invitee does not see the inviting account: its name through the owner's function. */
export async function inviterName(db: DbInterface, id: number): Promise<string | null> {
  return (await db.get<{ username: string }>('SELECT username FROM sys_account_short($1)', [id]))?.username ?? null;
}

// Invitations and links across two accounts go through the owner's functions of migration 0224.
/** The main accounts above `uid`, by name: the household line of a notice mail to any account. */
export async function parentNames(db: DbInterface, uid: number): Promise<string[]> {
  return (await db.all<{ name: string }>('SELECT name FROM sys_household_parent_names($1) AS name', [uid])).map(
    r => r.name,
  );
}

export async function cleanInvitationsOn(db: DbInterface): Promise<void> {
  await db.get('SELECT sys_household_invites_cleanup()');
}

export async function insertInvitation(
  db: DbInterface,
  tokenHash: string,
  main: number,
  expiresAt: Date,
): Promise<void> {
  await db.run('INSERT INTO account_link_invites (token_hash, main_user_id, expires_at) VALUES ($1,$2,$3)', [
    tokenHash,
    main,
    expiresAt,
  ]);
}

/** Claim a valid invitation for `sub`; returns the inviting account or null. */
export async function receiptsInvitation(db: DbInterface, tokenHash: string, sub: number): Promise<number | null> {
  const r = await db.get<{ main: number | null }>('SELECT sys_household_invite_redeem($1, $2) AS main', [
    tokenHash,
    sub,
  ]);
  return r?.main == null ? null : number(r.main);
}

export async function inviterToCode(db: DbInterface, tokenHash: string): Promise<number | null> {
  const r = await db.get<{ main: number | null }>('SELECT sys_household_inviter($1) AS main', [tokenHash]);
  return r?.main == null ? null : number(r.main);
}

export async function giveInvitationFree(db: DbInterface, tokenHash: string): Promise<void> {
  await db.get('SELECT sys_household_invite_release($1)', [tokenHash]);
}

/** Link and delete the note about an earlier separation of the same chain; only with the invitation `sub`
 * just redeemed from `main`. @returns false without such an invitation */
export async function link(tx: DbInterface, tokenHash: string, main: number, sub: number): Promise<boolean> {
  return (
    (await tx.get<{ ok: boolean }>('SELECT sys_household_link($1, $2, $3) AS ok', [tokenHash, main, sub]))?.ok === true
  );
}

/** Unlink; without `main` all parent accounts of `sub`. @returns count */
export async function separate(db: DbInterface, main: number | null, sub: number): Promise<number> {
  const r =
    main === null
      ? await db.run('DELETE FROM account_links WHERE sub_user_id = $1', [sub])
      : await db.run('DELETE FROM account_links WHERE main_user_id = $1 AND sub_user_id = $2', [main, sub]);
  return r.changes ?? 0;
}

/** Unlink all main accounts of `sub` and discard its open invitations; returns the names of the unlinked. */
export async function resolveSubAccountAndInvitations(
  tx: DbInterface,
  sub: number,
): Promise<{ mainAccounts: string[]; invitations: number }> {
  const r = await tx.get<{ main_names: string[]; invitations: number }>('SELECT * FROM sys_household_resolve_sub($1)', [
    sub,
  ]);
  return { mainAccounts: r?.main_names ?? [], invitations: r?.invitations ?? 0 };
}

export async function deleteSeparatedHint(db: DbInterface, main: number, sub: number): Promise<number> {
  const r = await db.run('DELETE FROM household_former_links WHERE main_user_id = $1 AND sub_user_id = $2', [
    main,
    sub,
  ]);
  return r.changes ?? 0;
}

export async function openInvitations(db: DbInterface, main: number): Promise<number> {
  const r = await db.get<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM account_link_invites
      WHERE main_user_id = $1 AND used_at IS NULL AND expires_at > NOW()`,
    [main],
  );
  return r?.n ?? 0;
}

export interface SeparateChain {
  id: number;
  username: string;
  via: string | null;
}

export async function separateChains(
  db: DbInterface,
  l: HouseholdReadContract,
  main: number,
): Promise<SeparateChain[]> {
  const rows = await db.all<{ id: number | string; username: string; via: string | null }>(
    `SELECT f.sub_user_id AS id, u.username, v.username AS via
       FROM household_former_links f
       JOIN ${l.ACCOUNTS} u ON u.id = f.sub_user_id
       LEFT JOIN ${l.ACCOUNTS} v ON v.id = f.via_user_id
      WHERE f.main_user_id = $1 ORDER BY u.username`,
    [main],
  );
  return rows.map(g => ({ id: number(g.id), username: g.username, via: g.via ?? null }));
}

/** A fixed list so that a request value never gets into the name. */
const ACQUISITIONS = { set: 'setAcquisitions', part: 'partAcquisitions', fig: 'figAcquisitions' } as const;
export type AcquisitionKind = keyof typeof ACQUISITIONS;

/** The owner of an acquisition row, or null if it does not exist. */
export async function entryOwner(
  db: DbInterface,
  l: HouseholdReadContract,
  kind: AcquisitionKind,
  id: number,
): Promise<number | null> {
  const r = await db.get<{ user_id: number | string }>(
    `SELECT user_id FROM ${l[ACQUISITIONS[kind]]()} e WHERE id = $1`,
    [id],
  );
  return r ? number(r.user_id) : null;
}

export function userNames(db: DbInterface, l: HouseholdReadContract, uids: number[]) {
  return db.all<{ id: number | string; username: string }>(
    `SELECT id, username FROM ${l.ACCOUNTS} k WHERE id = ANY($1)`,
    [uids],
  );
}
