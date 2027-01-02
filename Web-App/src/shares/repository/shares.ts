/** SQL over shares, codes, guest sessions and the access log. The owner's side runs under row
 * security; the guest's side in the web system frame, through the owner's functions (migration 0220). */
import type { DbInterface } from '../../../db/database';
import type { Columns } from '../../../db/rows';
import { seal, shareFieldContext, unseal } from '../../infra/personalData';

export type ShareRow = Columns<
  'shares',
  | 'id'
  | 'user_id'
  | 'email'
  | 'invitee_name'
  | 'owner_name'
  | 'views'
  | 'show_purchase_prices'
  | 'language'
  | 'created_at'
  | 'expires_at'
  | 'revoked_at'
  | 'last_opened_at'
>;
const SHARE_COLUMNS =
  'id, user_id, email, invitee_name, owner_name, views, show_purchase_prices, language, created_at, expires_at, revoked_at, last_opened_at';

/** Address and names are sealed per share (personalData.ts); only the opened row leaves the repository. */
function opened<T extends ShareRow>(row: T): T;
function opened<T extends ShareRow>(row: T | undefined): T | undefined;
function opened<T extends ShareRow>(row: T | undefined): T | undefined {
  if (!row) return row;
  const open = (c: 'email' | 'invitee_name' | 'owner_name') =>
    unseal(row[c], shareFieldContext(row.user_id, row.id, c)) ?? '';
  return { ...row, email: open('email'), invitee_name: open('invitee_name'), owner_name: open('owner_name') };
}

/** A revoked share is over for its owner and leaves the list at once. Its row stays until dropEnded, so a guest
 * who still opens the link reads "revoked" instead of "unknown". */
export async function sharesOf(
  db: DbInterface,
  uid: number,
): Promise<(ShareRow & { devices: number; unbound_devices: number })[]> {
  const rows = await db.all<ShareRow & { devices: string; unbound_devices: string }>(
    `SELECT ${SHARE_COLUMNS.replace(/(^|, )/g, '$1s.')},
            (SELECT count(*) FROM share_sessions ss WHERE ss.share_id = s.id) AS devices,
            (SELECT count(*) FROM share_sessions ss
              WHERE ss.share_id = s.id AND ss.client = 'app' AND ss.request_key IS NULL) AS unbound_devices
       FROM shares s WHERE s.user_id = $1 AND s.revoked_at IS NULL ORDER BY s.created_at DESC, s.id DESC`,
    [uid],
  );
  return rows.map(r => opened({ ...r, devices: Number(r.devices), unbound_devices: Number(r.unbound_devices) }));
}

export type AccessEntry = Columns<'share_access_log', 'share_id' | 'occurred_at' | 'event' | 'client'>;

export function accessLogOf(db: DbInterface, shareIds: number[]): Promise<AccessEntry[]> {
  return db.all<AccessEntry>(
    `SELECT share_id, occurred_at, event, client FROM share_access_log
      WHERE share_id = ANY($1) ORDER BY occurred_at DESC, id DESC`,
    [shareIds],
  );
}

/** Ended shares (and with them sessions, codes and log) go some time after their end. */
export async function dropEnded(db: DbInterface, uid: number, days: number): Promise<void> {
  await db.run(
    `DELETE FROM shares WHERE user_id = $1
        AND COALESCE(revoked_at, expires_at) < now() - make_interval(days => $2)`,
    [uid, days],
  );
}

export async function activeShares(db: DbInterface, uid: number): Promise<number> {
  const r = await db.get<{ n: string }>(
    'SELECT count(*) AS n FROM shares WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()',
    [uid],
  );
  return Number(r?.n ?? 0);
}

interface NewShare {
  uid: number;
  email: string;
  inviteeName: string;
  ownerName: string;
  views: string[];
  showPurchasePrices: boolean;
  language: string;
  tokenHash: string;
  expiresAt: Date;
}

/** The id before the INSERT: it is part of the context the address and names are sealed with. */
export async function insertShare(db: DbInterface, s: NewShare): Promise<ShareRow> {
  const id = (await db.get<{ id: number }>("SELECT nextval(pg_get_serial_sequence('shares', 'id'))::int AS id"))!.id;
  const sealed = (v: string, c: 'email' | 'invitee_name' | 'owner_name') => seal(v, shareFieldContext(s.uid, id, c));
  const row = await db.get<ShareRow>(
    `INSERT INTO shares (id, user_id, email, invitee_name, owner_name, views, show_purchase_prices, language, token_hash, expires_at)
     OVERRIDING SYSTEM VALUE
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ${SHARE_COLUMNS}`,
    [
      id,
      s.uid,
      sealed(s.email, 'email'),
      sealed(s.inviteeName, 'invitee_name'),
      sealed(s.ownerName, 'owner_name'),
      s.views,
      s.showPurchasePrices,
      s.language,
      s.tokenHash,
      s.expiresAt,
    ],
  );
  if (!row) throw new Error('INSERT INTO shares returned no row');
  return opened(row);
}

export async function shareOf(db: DbInterface, uid: number, id: number): Promise<ShareRow | undefined> {
  return opened(
    await db.get<ShareRow>(`SELECT ${SHARE_COLUMNS} FROM shares WHERE user_id = $1 AND id = $2`, [uid, id]),
  );
}

export async function deleteShare(db: DbInterface, uid: number, id: number): Promise<void> {
  await db.run('DELETE FROM shares WHERE user_id = $1 AND id = $2', [uid, id]);
}

export async function setExpiry(
  db: DbInterface,
  uid: number,
  id: number,
  expiresAt: Date,
): Promise<ShareRow | undefined> {
  return opened(
    await db.get<ShareRow>(
      `UPDATE shares SET expires_at = $3 WHERE user_id = $1 AND id = $2 AND revoked_at IS NULL RETURNING ${SHARE_COLUMNS}`,
      [uid, id, expiresAt],
    ),
  );
}

/** A new link replaces the old one because the old one may have leaked: every session opened with it and an
 * open code go too, so whoever holds it loses access at once, in every web process. */
export async function rotateToken(
  db: DbInterface,
  uid: number,
  id: number,
  tokenHash: string,
): Promise<ShareRow | undefined> {
  const row = opened(
    await db.get<ShareRow>(
      `UPDATE shares SET token_hash = $3, bound_request_key = NULL
      WHERE user_id = $1 AND id = $2 AND revoked_at IS NULL RETURNING ${SHARE_COLUMNS}`,
      [uid, id, tokenHash],
    ),
  );
  if (!row) return undefined;
  await db.run('DELETE FROM share_sessions WHERE share_id = $1', [id]);
  await db.run('DELETE FROM share_codes WHERE share_id = $1', [id]);
  return row;
}

/** Sessions and an open code go with the share: a revoked share leaves nothing that could open it. */
export async function revoke(db: DbInterface, uid: number, id: number): Promise<ShareRow | undefined> {
  const row = await db.get<ShareRow>(
    `UPDATE shares SET revoked_at = COALESCE(revoked_at, now()) WHERE user_id = $1 AND id = $2 RETURNING ${SHARE_COLUMNS}`,
    [uid, id],
  );
  if (!row) return undefined;
  await db.run('DELETE FROM share_sessions WHERE share_id = $1', [id]);
  await db.run('DELETE FROM share_codes WHERE share_id = $1', [id]);
  return opened(row);
}

/** Every share of the account ends with its other accesses (src/account endAccesses), sessions and
 * codes with it. Runs in the account area's transaction, in the system frame; through the owner's function
 * (migration 0220), since no system role holds the share tables. @returns active ones ended */
export async function endAllShares(db: DbInterface, uid: number): Promise<number> {
  return (await db.get<{ n: number }>('SELECT public.share_end_all($1) AS n', [uid]))?.n ?? 0;
}

// ── The guest's side (web system frame, the functions of migration 0220) ──────

export async function shareByToken(db: DbInterface, tokenHash: string): Promise<ShareRow | undefined> {
  return opened(await db.get<ShareRow>(`SELECT ${SHARE_COLUMNS} FROM public.share_by_token($1)`, [tokenHash]));
}

/** Binds the share to [key] if it is not bound yet; null [key] only reads. @returns the bound key, or null */
export async function claimShare(db: DbInterface, shareId: number, key: string | null): Promise<string | null> {
  const row = await db.get<{ bound: string | null }>('SELECT public.share_claim($1, $2) AS bound', [shareId, key]);
  return row?.bound ?? null;
}

export async function putCode(db: DbInterface, shareId: number, hash: string, expiresAt: Date): Promise<void> {
  await db.run('SELECT public.share_code_put($1, $2, $3)', [shareId, hash, expiresAt]);
}

export type CodeRow = Columns<'share_codes', 'code_hash' | 'expires_at' | 'attempts'>;

/** Counts the attempt before the comparison: two requests at once both count. */
export function attemptCode(db: DbInterface, shareId: number): Promise<CodeRow | undefined> {
  return db.get<CodeRow>('SELECT code_hash, expires_at, attempts FROM public.share_code_attempt($1)', [shareId]);
}

export async function dropCode(db: DbInterface, shareId: number): Promise<void> {
  await db.run('SELECT public.share_code_drop($1)', [shareId]);
}

/** Only under the link the guest used: false if it was replaced or ended meanwhile (migration 0292). */
export async function insertSession(
  db: DbInterface,
  hash: string,
  share: { id: number; tokenHash: string },
  client: string,
  requestKey: string | null,
): Promise<boolean> {
  const row = await db.get<{ ok: boolean }>('SELECT public.share_session_open($1, $2, $3, $4, $5) AS ok', [
    hash,
    share.id,
    client,
    requestKey,
    share.tokenHash,
  ]);
  return row?.ok === true;
}

export type SessionRow = ShareRow &
  Columns<'share_sessions', 'client' | 'last_used_at' | 'request_key'> & {
    owner_active: Columns<'users', 'is_active'>['is_active'];
  };

/** With the owner's state: prove_share() refuses a deactivated owner, the guard says so first. */
export async function sessionByHash(db: DbInterface, hash: string): Promise<SessionRow | undefined> {
  return opened(
    await db.get<SessionRow>(
      `SELECT ${SHARE_COLUMNS}, client, last_used_at, request_key, owner_active FROM public.share_session_of($1)`,
      [hash],
    ),
  );
}

export async function touchSession(db: DbInterface, hash: string): Promise<void> {
  await db.run('SELECT public.share_session_touch($1)', [hash]);
}

export async function deleteSession(db: DbInterface, hash: string): Promise<void> {
  await db.run('SELECT public.share_session_close($1)', [hash]);
}

/** Remembers the image addresses a response of the share carried (keys from imageGrantKey). */
export async function grantImages(db: DbInterface, shareId: number, keys: string[]): Promise<void> {
  await db.run('SELECT public.share_images_grant($1, $2::text[])', [shareId, keys]);
}

export async function imageGranted(db: DbInterface, shareId: number, key: string): Promise<boolean> {
  return (
    (await db.get<{ granted: boolean }>('SELECT public.share_image_granted($1, $2) AS granted', [shareId, key]))
      ?.granted === true
  );
}

/** Appends and keeps only the newest entries of the share per event: the log stays bounded by itself,
 * and repeated opens cannot push out the confirmation of a new device. */
export async function logAccess(
  db: DbInterface,
  shareId: number,
  event: string,
  client: string,
  keep: number,
): Promise<void> {
  // Through the function (migration 0183): the web system role holds no rights on the log table.
  await db.run('SELECT public.share_log_access($1, $2, $3, $4)', [shareId, event, client, keep]);
}
