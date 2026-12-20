/** Values as the table holds them; decrypting, validating and defaults live in
 * src/settings/settings.ts. */
import type { DbInterface } from '../../../db/database';

export interface Entry {
  key: string;
  value: string;
}

export async function userValue(
  db: DbInterface,
  userId: number,
  key: string,
  d: DbInterface = db,
): Promise<string | null> {
  const r = await d.get<{ value: string }>('SELECT value FROM user_settings WHERE user_id = $1 AND key = $2', [
    userId,
    key,
  ]);
  return r?.value ?? null;
}

/** Another account's language or currency, in the system frame: the owner's function reads no other key. */
export async function foreignValue(db: DbInterface, userId: number, key: string): Promise<string | null> {
  return (
    (await db.get<{ value: string | null }>('SELECT sys_account_setting($1, $2) AS value', [userId, key]))?.value ??
    null
  );
}

/** The registration sets the language of the account it just created, before that account is proven. */
export async function writeForeignLanguage(db: DbInterface, userId: number, value: string): Promise<void> {
  await db.get('SELECT sys_account_language_put($1, $2)', [userId, value]);
}

/** Per key the account's own value and the global one it falls back to, in one round trip, in the
 * order asked. A `null` key reads only the global value. */
export function ownAndGlobalValues(
  db: DbInterface,
  userId: number,
  keys: readonly (string | null)[],
  globalKeys: readonly string[],
): Promise<Array<{ own: string | null; global: string | null }>> {
  return db.all(
    `SELECT (SELECT value FROM user_settings u WHERE u.user_id = $1 AND u.key = w.key) AS own,
            (SELECT value FROM global_settings g WHERE g.key = w.global_key) AS global
       FROM unnest($2::text[], $3::text[]) WITH ORDINALITY AS w(key, global_key, n)
      ORDER BY w.n`,
    [userId, keys, globalKeys],
  );
}

export async function globalValue(db: DbInterface, key: string): Promise<string | null> {
  const r = await db.get<{ value: string }>('SELECT value FROM global_settings WHERE key = $1', [key]);
  return r?.value ?? null;
}

export async function writeUserValue(db: DbInterface, userId: number, key: string, value: string): Promise<void> {
  await db.run(
    `INSERT INTO user_settings (user_id, key, value, updated_at) VALUES ($1, $2, $3, NOW())
     ON CONFLICT (user_id, key) DO UPDATE SET value = $3, updated_at = NOW()`,
    [userId, key, value],
  );
}

export async function deleteUserValue(db: DbInterface, userId: number, key: string): Promise<void> {
  await db.run('DELETE FROM user_settings WHERE user_id = $1 AND key = $2', [userId, key]);
}

/** A value from accounts `uids`; which account provides it is left open. */
export async function firstValueIn(db: DbInterface, uids: number[], key: string): Promise<string | null> {
  const r = await db.get<{ value: string }>('SELECT value FROM user_settings WHERE user_id = ANY($1) AND key = $2', [
    uids,
    key,
  ]);
  return r?.value ?? null;
}

export async function userValues(db: DbInterface, userId: number): Promise<Entry[]> {
  return db.all<Entry>('SELECT key, value FROM user_settings WHERE user_id = $1', [userId]);
}

export async function writeGlobalValue(db: DbInterface, key: string, value: string | null): Promise<void> {
  await db.run(
    `INSERT INTO global_settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW()`,
    [key, value],
  );
}

export async function deleteGlobalValueRows(db: DbInterface, keys: string[]): Promise<void> {
  await db.run('DELETE FROM global_settings WHERE key = ANY($1)', [keys]);
}

export async function globalValues(db: DbInterface, keys?: readonly string[]): Promise<Entry[]> {
  return keys
    ? db.all<Entry>('SELECT key, value FROM global_settings WHERE key = ANY($1)', [[...keys]])
    : db.all<Entry>('SELECT key, value FROM global_settings');
}

/** Only while the old value is still there — otherwise another process has already written. */
export async function replaceGlobalValue(
  db: DbInterface,
  key: string,
  oldValue: string,
  newValue: string | null,
): Promise<boolean> {
  const r = await db.run('UPDATE global_settings SET value = $1, updated_at = NOW() WHERE key = $2 AND value = $3', [
    newValue,
    key,
    oldValue,
  ]);
  return (r.changes ?? 0) > 0;
}
