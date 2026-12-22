/** Seals the addresses and names stored before migration 0260 (and those a restore brings back), and
 * re-seals them after a key rotation. Runs in the jobs service at start, across all accounts. */
import type { DbInterface } from '../../../db/database';
import { decrypt, isEncrypted, rekey, type Context } from '../../infra/secret';
import { accountAddressContext, accountNameContext, addressSearch } from '../../infra/personalData';
import { log } from '../../infra/log';

const ADDRESSES = ['email', 'new_email', 'email_revert_to'] as const;
const NAMES = ['first_name', 'last_name'] as const;
const SEALED = [...ADDRESSES, ...NAMES] as const;
type Column = (typeof SEALED)[number];
type Stored = { id: number } & Record<Column, string | null> &
  Record<`${(typeof ADDRESSES)[number]}_search`, string | null>;

const contextOf = (id: number, c: Column): Context =>
  c === 'first_name' || c === 'last_name' ? accountNameContext(id, c) : accountAddressContext(id);

/** The plaintext and the value to store; null if the key does not open it (the row stays as it is). */
function resealed(value: string | null, k: Context): { plain: string | null; stored: string | null } | null {
  if (value === null || value === '') return { plain: value, stored: value };
  const plain = isEncrypted(value) ? decrypt(value, k) : value;
  if (plain === null) return null;
  return { plain, stored: rekey(value, k) ?? value };
}

/** '' stays as it is: nothing to seal, and selecting it would repeat on every start. */
const notSealed = (c: string): string => `(${c} <> '' AND ${c} NOT LIKE 'v2:%')`;

function unsealedCondition(): string {
  const plain = SEALED.map(notSealed);
  const searchless = ADDRESSES.map(c => `(${c} IS NOT NULL AND ${c} <> '' AND ${c}_search IS NULL)`);
  return [...plain, ...searchless].join(' OR ');
}

/** Rows with plaintext or without search value; `all` after a key rotation, since the search value
 * hangs off the key. A row changed meanwhile stays; an address another account holds under a different
 * case is reported and stays plaintext, still found by the fallback of 0260. @returns rows rewritten */
export async function sealStoredAccounts(db: DbInterface, all = false): Promise<number> {
  const columns = ['id', ...SEALED, ...ADDRESSES.map(c => `${c}_search`)].join(', ');
  let n = 0;
  for (const row of await db.all<Stored>(
    `SELECT ${columns} FROM users${all ? '' : ` WHERE ${unsealedCondition()}`} ORDER BY id`,
  )) {
    const next = SEALED.map(c => resealed(row[c], contextOf(row.id, c)));
    if (next.some(v => v === null)) continue;
    const values = next as { plain: string | null; stored: string | null }[];
    const searches = ADDRESSES.map((_, i) => (values[i]!.plain ? addressSearch(values[i]!.plain!) : null));
    if (
      SEALED.every((c, i) => values[i]!.stored === row[c]) &&
      ADDRESSES.every((c, i) => searches[i] === row[`${c}_search`])
    )
      continue;
    try {
      n +=
        (
          await db.run(
            `UPDATE users SET ${SEALED.map((c, i) => `${c} = $${i + 2}`).join(', ')},
                    ${ADDRESSES.map((c, i) => `${c}_search = $${i + 7}`).join(', ')}
              WHERE id = $1 AND ${SEALED.map((c, i) => `${c} IS NOT DISTINCT FROM $${i + 10}`).join(' AND ')}`,
            [row.id, ...values.map(v => v.stored), ...searches, ...SEALED.map(c => row[c])],
          )
        ).changes || 0;
    } catch (e) {
      if ((e as { code?: string }).code !== '23505') throw e;
      log.warn(`⚠️ [personal data] account ${row.id}: its address is another account's too; left unsealed`);
    }
  }
  return n;
}

/** The copies before a migration hold the same rows: sealed in place, so the copy names nobody either. */
export async function sealAccountCopies(db: DbInterface, all = false): Promise<number> {
  let n = 0;
  for (const { schema } of await db.all<{ schema: string }>(
    `SELECT table_schema AS schema FROM information_schema.tables
      WHERE table_name = 'users' AND table_schema ~ '^(pre|vor)_migration_[0-9]+$'`,
  )) {
    const present = new Set(
      (
        await db.all<{ name: string }>(
          `SELECT column_name AS name FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'users'`,
          [schema],
        )
      ).map(r => r.name),
    );
    const columns = SEALED.filter(c => present.has(c));
    if (!columns.length) continue;
    const where = all ? '' : ` WHERE ${columns.map(notSealed).join(' OR ')}`;
    for (const row of await db.all<Stored>(`SELECT id, ${columns.join(', ')} FROM ${schema}.users${where}`)) {
      const next = columns.map(c => resealed(row[c], contextOf(row.id, c)));
      if (next.some(v => v === null) || columns.every((c, i) => next[i]!.stored === row[c])) continue;
      n +=
        (
          await db.run(
            `UPDATE ${schema}.users SET ${columns.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`,
            [row.id, ...next.map(v => v!.stored)],
          )
        ).changes || 0;
    }
  }
  return n;
}
