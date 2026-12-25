/** Seals the guest's address and both names of shares stored before migration 0260, in the table and
 * in the copies before migrations; `all` re-seals after a key rotation. Jobs service, at start. */
import type { DbInterface } from '../../../db/database';
import { decrypt, isEncrypted, rekey } from '../../infra/secret';
import { shareFieldContext } from '../../infra/personalData';

const SEALED = ['email', 'invitee_name', 'owner_name'] as const;
type Stored = { id: number; user_id: number } & Record<(typeof SEALED)[number], string>;

const notSealed = (c: string) => `(${c} <> '' AND ${c} NOT LIKE 'v2:%')`;

/** Changed values per column, or null when the key opens one of them not (the row stays). */
function resealedRow(row: Stored): string[] | null {
  const next: string[] = [];
  for (const c of SEALED) {
    const k = shareFieldContext(row.user_id, row.id, c);
    const value = row[c];
    if (isEncrypted(value) && decrypt(value, k) === null) return null;
    next.push(rekey(value, k) ?? value);
  }
  return next;
}

async function sealIn(db: DbInterface, schema: string, all: boolean): Promise<number> {
  let n = 0;
  const where = all ? '' : ` WHERE ${SEALED.map(notSealed).join(' OR ')}`;
  for (const row of await db.all<Stored>(`SELECT id, user_id, ${SEALED.join(', ')} FROM ${schema}.shares${where}`)) {
    const next = resealedRow(row);
    if (!next || SEALED.every((c, i) => next[i] === row[c])) continue;
    n +=
      (
        await db.run(
          `UPDATE ${schema}.shares SET ${SEALED.map((c, i) => `${c} = $${i + 2}`).join(', ')}
            WHERE id = $1 AND ${SEALED.map((c, i) => `${c} = $${i + 5}`).join(' AND ')}`,
          [row.id, ...next, ...SEALED.map(c => row[c])],
        )
      ).changes || 0;
  }
  return n;
}

/** @returns rows rewritten */
export async function sealStoredShares(db: DbInterface, all = false): Promise<number> {
  let n = await sealIn(db, 'public', all);
  for (const { schema } of await db.all<{ schema: string }>(
    `SELECT table_schema AS schema FROM information_schema.tables
      WHERE table_name = 'shares' AND table_schema ~ '^(pre|vor)_migration_[0-9]+$'`,
  ))
    n += await sealIn(db, schema, all);
  return n;
}
