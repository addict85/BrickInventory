/** New-device notices (migration 0151). The tables belong to the owner alone: the web process only
 * shows a device secret to confirm_known_device(), the jobs service reads notices and sets sent_at. */
import type { DbInterface } from '../../../db/database';

export type SignInNotice = { id: string; kind: 'session' | 'token'; label: string | null; created_at: Date };

/** @returns whether the device was known (or is the account's first): only then is the notice dropped */
export async function confirmKnownDevice(db: DbInterface, sessionHash: string, secret: string): Promise<boolean> {
  const r = await db.get<{ known: boolean }>('SELECT confirm_known_device($1, $2) AS known', [sessionHash, secret]);
  return r?.known === true;
}

export async function forgetDevices(db: DbInterface, uid: number): Promise<void> {
  await db.get('SELECT forget_known_devices($1)', [uid]);
}

/** Accounts with a notice old enough that a known device would have dropped it, and no mail within the hour. */
export async function dueAccounts(db: DbInterface, waitSeconds: number): Promise<number[]> {
  const rows = await db.all<{ user_id: number }>(
    `SELECT n.user_id FROM sign_in_notices n
      WHERE n.suppressed_at IS NULL AND n.sent_at IS NULL AND n.created_at < now() - make_interval(secs => $1)
        AND NOT EXISTS (SELECT 1 FROM sign_in_notices m
                         WHERE m.user_id = n.user_id AND m.sent_at > now() - interval '1 hour')
      GROUP BY n.user_id ORDER BY min(n.created_at)`,
    [waitSeconds],
  );
  return rows.map(r => r.user_id);
}

/** Claimed before the mail goes out: a second run cannot send the same notices again. */
export function claim(db: DbInterface, uid: number, waitSeconds: number): Promise<SignInNotice[]> {
  return db.all<SignInNotice>(
    `UPDATE sign_in_notices SET sent_at = now()
      WHERE user_id = $1 AND suppressed_at IS NULL AND sent_at IS NULL
        AND created_at < now() - make_interval(secs => $2)
      RETURNING id::text AS id, kind, label, created_at`,
    [uid, waitSeconds],
  );
}

export async function release(db: DbInterface, ids: string[]): Promise<void> {
  await db.run('UPDATE sign_in_notices SET sent_at = NULL WHERE id = ANY($1::bigint[])', [ids]);
}

export async function cleanup(db: DbInterface): Promise<number> {
  return (await db.get<{ gone: number }>('SELECT sign_in_cleanup() AS gone'))?.gone ?? 0;
}
