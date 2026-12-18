/** SQL over shares, codes, guest sessions and the access log. The owner's side runs under row
 * security; the guest's side in the web system frame (context.ts says where). */
import type { DbInterface } from '../../../db/database';
import type { Columns } from '../../../db/rows';
import { usersTable } from '../../account/readPort';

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

export async function sharesOf(
  db: DbInterface,
  uid: number,
): Promise<(ShareRow & { devices: number; unbound_devices: number })[]> {
  const rows = await db.all<ShareRow & { devices: string; unbound_devices: string }>(
    `SELECT ${SHARE_COLUMNS.replace(/(^|, )/g, '$1s.')},
            (SELECT count(*) FROM share_sessions ss WHERE ss.share_id = s.id) AS devices,
            (SELECT count(*) FROM share_sessions ss
              WHERE ss.share_id = s.id AND ss.client = 'app' AND ss.request_key IS NULL) AS unbound_devices
       FROM shares s WHERE s.user_id = $1 ORDER BY s.created_at DESC, s.id DESC`,
    [uid],
  );
  return rows.map(r => ({ ...r, devices: Number(r.devices), unbound_devices: Number(r.unbound_devices) }));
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

export interface NewShare {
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

export async function insertShare(db: DbInterface, s: NewShare): Promise<ShareRow> {
  const row = await db.get<ShareRow>(
    `INSERT INTO shares (user_id, email, invitee_name, owner_name, views, show_purchase_prices, language, token_hash, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${SHARE_COLUMNS}`,
    [s.uid, s.email, s.inviteeName, s.ownerName, s.views, s.showPurchasePrices, s.language, s.tokenHash, s.expiresAt],
  );
  if (!row) throw new Error('INSERT INTO shares returned no row');
  return row;
}

export function shareOf(db: DbInterface, uid: number, id: number): Promise<ShareRow | undefined> {
  return db.get<ShareRow>(`SELECT ${SHARE_COLUMNS} FROM shares WHERE user_id = $1 AND id = $2`, [uid, id]);
}

export async function deleteShare(db: DbInterface, uid: number, id: number): Promise<void> {
  await db.run('DELETE FROM shares WHERE user_id = $1 AND id = $2', [uid, id]);
}

export function setExpiry(db: DbInterface, uid: number, id: number, expiresAt: Date): Promise<ShareRow | undefined> {
  return db.get<ShareRow>(
    `UPDATE shares SET expires_at = $3 WHERE user_id = $1 AND id = $2 AND revoked_at IS NULL RETURNING ${SHARE_COLUMNS}`,
    [uid, id, expiresAt],
  );
}

export function setToken(db: DbInterface, uid: number, id: number, tokenHash: string): Promise<ShareRow | undefined> {
  return db.get<ShareRow>(
    `UPDATE shares SET token_hash = $3, bound_request_key = NULL
      WHERE user_id = $1 AND id = $2 AND revoked_at IS NULL RETURNING ${SHARE_COLUMNS}`,
    [uid, id, tokenHash],
  );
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
  return row;
}

/** Every share of the account ends with its other accesses (src/account endAccesses), sessions and
 * codes with it. Runs in the account area's transaction, in the system frame. @returns active ones ended */
export async function endAllShares(db: DbInterface, uid: number): Promise<number> {
  const ended = await db.all<{ active: boolean }>(
    `UPDATE shares SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL
     RETURNING expires_at > now() AS active`,
    [uid],
  );
  await db.run('DELETE FROM share_sessions WHERE share_id IN (SELECT id FROM shares WHERE user_id = $1)', [uid]);
  await db.run('DELETE FROM share_codes WHERE share_id IN (SELECT id FROM shares WHERE user_id = $1)', [uid]);
  return ended.filter(r => r.active).length;
}

// ── The guest's side (web system frame) ───────────────────────────────────────

export function shareByToken(db: DbInterface, tokenHash: string): Promise<ShareRow | undefined> {
  return db.get<ShareRow>(`SELECT ${SHARE_COLUMNS} FROM shares WHERE token_hash = $1`, [tokenHash]);
}

/** Binds the share to [key] if it is not bound yet; null [key] only reads. @returns the bound key, or null */
export async function claimShare(db: DbInterface, shareId: number, key: string | null): Promise<string | null> {
  const row = await db.get<{ bound: string | null }>(
    `WITH b AS (UPDATE shares SET bound_request_key = $2
                 WHERE id = $1 AND bound_request_key IS NULL AND $2::text IS NOT NULL RETURNING bound_request_key)
     SELECT COALESCE((SELECT bound_request_key FROM b), (SELECT bound_request_key FROM shares WHERE id = $1)) AS bound`,
    [shareId, key],
  );
  return row?.bound ?? null;
}

export async function putCode(db: DbInterface, shareId: number, hash: string, expiresAt: Date): Promise<void> {
  await db.run(
    `INSERT INTO share_codes (share_id, code_hash, expires_at) VALUES ($1, $2, $3)
     ON CONFLICT (share_id) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0`,
    [shareId, hash, expiresAt],
  );
}

export type CodeRow = Columns<'share_codes', 'code_hash' | 'expires_at' | 'attempts'>;

/** Counts the attempt before the comparison: two requests at once both count. */
export function attemptCode(db: DbInterface, shareId: number): Promise<CodeRow | undefined> {
  return db.get<CodeRow>(
    `UPDATE share_codes SET attempts = attempts + 1 WHERE share_id = $1
     RETURNING code_hash, expires_at, attempts`,
    [shareId],
  );
}

export async function dropCode(db: DbInterface, shareId: number): Promise<void> {
  await db.run('DELETE FROM share_codes WHERE share_id = $1', [shareId]);
}

export async function insertSession(
  db: DbInterface,
  hash: string,
  shareId: number,
  client: string,
  requestKey: string | null,
): Promise<void> {
  await db.run('INSERT INTO share_sessions (session_hash, share_id, client, request_key) VALUES ($1, $2, $3, $4)', [
    hash,
    shareId,
    client,
    requestKey,
  ]);
}

export type SessionRow = ShareRow &
  Columns<'share_sessions', 'client' | 'last_used_at' | 'request_key'> & {
    owner_active: Columns<'users', 'is_active'>['is_active'];
  };

/** With the owner's state: prove_share() refuses a deactivated owner, the guard says so first. */
export function sessionByHash(db: DbInterface, hash: string): Promise<SessionRow | undefined> {
  return db.get<SessionRow>(
    `SELECT ${SHARE_COLUMNS.replace(/(^|, )/g, '$1s.')}, ss.client, ss.last_used_at, ss.request_key, u.is_active AS owner_active
       FROM share_sessions ss JOIN shares s ON s.id = ss.share_id JOIN ${usersTable()} u ON u.id = s.user_id
      WHERE ss.session_hash = $1`,
    [hash],
  );
}

export async function touchSession(db: DbInterface, hash: string): Promise<void> {
  await db.run('UPDATE share_sessions SET last_used_at = now() WHERE session_hash = $1', [hash]);
}

export async function deleteSession(db: DbInterface, hash: string): Promise<void> {
  await db.run('DELETE FROM share_sessions WHERE session_hash = $1', [hash]);
}

/** Remembers the image addresses a response of the share carried (keys from imageGrantKey). */
export async function grantImages(db: DbInterface, shareId: number, keys: string[]): Promise<void> {
  await db.run(
    `INSERT INTO share_image_grants (share_id, image_key) SELECT $1, k FROM unnest($2::text[]) AS k
     ON CONFLICT DO NOTHING`,
    [shareId, keys],
  );
}

export async function imageGranted(db: DbInterface, shareId: number, key: string): Promise<boolean> {
  return !!(await db.get('SELECT 1 FROM share_image_grants WHERE share_id = $1 AND image_key = $2', [shareId, key]));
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
  await db.run('INSERT INTO share_access_log (share_id, event, client) VALUES ($1, $2, $3)', [shareId, event, client]);
  await db.run(
    `DELETE FROM share_access_log WHERE share_id = $1 AND event = $3 AND id NOT IN
       (SELECT id FROM share_access_log WHERE share_id = $1 AND event = $3
         ORDER BY occurred_at DESC, id DESC LIMIT $2)`,
    [shareId, keep, event],
  );
  if (event !== 'code_sent') await db.run('UPDATE shares SET last_opened_at = now() WHERE id = $1', [shareId]);
}
