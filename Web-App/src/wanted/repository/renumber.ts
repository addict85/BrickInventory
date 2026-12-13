import type { DbInterface } from '../../../db/database';

/** Wanted rows that already exist at the target stay under the old number rather than overwrite a choice. */
export async function renumberWanted(db: DbInterface, uid: number, from: string, to: string) {
  const moved = (
    await db.run(
      `UPDATE wanted o SET set_number = $3 WHERE o.user_id = $1 AND o.set_number = $2
          AND NOT EXISTS (SELECT 1 FROM wanted n WHERE n.user_id = $1 AND n.set_number = $3 AND n.condition = o.condition)`,
      [uid, from, to],
    )
  ).changes;
  const kept = (await db.all('SELECT 1 FROM wanted WHERE user_id = $1 AND set_number = $2', [uid, from])).length;
  return { moved, kept };
}
