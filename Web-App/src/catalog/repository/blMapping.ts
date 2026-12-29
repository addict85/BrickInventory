import type { DbInterface } from '../../../db/database';
import { rbColorsTable, type BlKind } from '../readPort';

/** NULLIF(bl, rb) is THE one spelling for "no differing number";
 * a second form would mean two statements for the same thing. */

/** A row without `fetched_at` only knows Brick Owl's number (repository/boMapping.ts): BrickLink's was not looked
 * up yet, so the row counts as missing here. */
const LOOKED_UP = '(fetched_at IS NOT NULL OR bl_id IS NOT NULL)';

/** Only verified sources write shared data, and an existing value stays:
 * only an empty row ("looked up") is filled. */
const ONLY_FILL_EMPTY = `ON CONFLICT (type, rb_id) DO UPDATE SET bl_id = EXCLUDED.bl_id, fetched_at = NOW()
     WHERE bl_mapping.bl_id IS NULL AND (EXCLUDED.bl_id IS NOT NULL OR bl_mapping.fetched_at IS NULL)`;

export async function writeBlNumber(db: DbInterface, kind: BlKind, rbId: string, blId: string): Promise<void> {
  await db.run(`INSERT INTO bl_mapping (type, rb_id, bl_id) VALUES ($1,$2,NULLIF($3,$2)) ${ONLY_FILL_EMPTY}`, [
    kind,
    rbId,
    blId,
  ]);
}

/** An account's input; the newest applies. */
export async function writeBlNumberOwn(
  db: DbInterface,
  uid: number,
  kind: BlKind,
  rbId: string,
  blId: string,
): Promise<void> {
  await db.run(
    `INSERT INTO bl_mapping_custom (user_id, type, rb_id, bl_id) VALUES ($1,$2,$3,$4)
     ON CONFLICT (user_id, type, rb_id) DO UPDATE SET bl_id = EXCLUDED.bl_id, updated_at = NOW()`,
    [uid, kind, rbId, blId],
  );
}

export async function writeBlNumbers(
  db: { run: (sql: string, p?: unknown[]) => Promise<unknown> },
  kind: BlKind,
  rbIds: string[],
  blIds: string[],
): Promise<void> {
  await db.run(
    `INSERT INTO bl_mapping (type, rb_id, bl_id)
     SELECT $1, r, NULLIF(b, r) FROM unnest($2::text[], $3::text[]) AS x(r, b)
     ${ONLY_FILL_EMPTY}`,
    [kind, rbIds, blIds],
  );
}

/** The own row of the accounts `accounts` (in their order) before the shared one. */
const OWN_FIRST = `(SELECT e.bl_id FROM bl_mapping_custom e
      WHERE e.user_id = ANY($3::int[]) AND e.type = $1 AND e.rb_id = q.rb_id
      ORDER BY array_position($3::int[], e.user_id) LIMIT 1)`;

export async function differingNumber(
  db: DbInterface,
  kind: BlKind,
  rbId: string,
  accounts: number[] = [],
): Promise<string | null> {
  const row = accounts.length
    ? await db.get<{ bl_id: string | null }>(
        `SELECT NULLIF(COALESCE(${OWN_FIRST}, g.bl_id), q.rb_id) AS bl_id
         FROM (SELECT $2::text AS rb_id) q LEFT JOIN bl_mapping g ON g.type = $1 AND g.rb_id = q.rb_id`,
        [kind, rbId, accounts],
      )
    : await db.get<{ bl_id: string | null }>('SELECT bl_id FROM bl_mapping WHERE type=$1 AND rb_id=$2', [kind, rbId]);
  return row?.bl_id || null;
}

/** null only if there is no row (never looked up). */
export async function effectiveNumber(
  db: DbInterface,
  kind: BlKind,
  rbId: string,
  accounts: number[] = [],
): Promise<string | null> {
  if (accounts.length) return (await effectiveNumbers(db, kind, [rbId], accounts))[0]?.nr ?? null;
  const row = await db.get<{ nr: string }>(
    `SELECT COALESCE(bl_id, rb_id) AS nr FROM bl_mapping WHERE type=$1 AND rb_id=$2 AND ${LOOKED_UP}`,
    [kind, rbId],
  );
  return row?.nr || null;
}

export function effectiveNumbers(db: DbInterface, kind: BlKind, rbIds: string[], accounts: number[] = []) {
  if (!accounts.length)
    return db.all<{ rb_id: string; nr: string }>(
      `SELECT rb_id, COALESCE(bl_id, rb_id) AS nr FROM bl_mapping
      WHERE type=$1 AND rb_id = ANY($2) AND ${LOOKED_UP}`,
      [kind, rbIds],
    );
  return db.all<{ rb_id: string; nr: string }>(
    `SELECT q.rb_id, COALESCE(${OWN_FIRST}, g.bl_id, q.rb_id) AS nr
       FROM unnest($2::text[]) AS q(rb_id)
       LEFT JOIN bl_mapping g ON g.type = $1 AND g.rb_id = q.rb_id
      WHERE g.fetched_at IS NOT NULL OR g.bl_id IS NOT NULL OR ${OWN_FIRST} IS NOT NULL`,
    [kind, rbIds, accounts],
  );
}

/** Only colors the catalog knows: the CSV import creates the rows, the sync adds the number. */
export async function writeBlColorNumbers(db: DbInterface, colorIds: number[], blColorIds: number[]): Promise<void> {
  await db.run(
    `UPDATE ${rbColorsTable()} rb_colors SET bl_color_id = x.bl
       FROM unnest($1::int[], $2::int[]) AS x(id, bl)
      WHERE rb_colors.id = x.id AND rb_colors.bl_color_id IS DISTINCT FROM x.bl`,
    [colorIds, blColorIds],
  );
}

export function blColorNumbers(db: DbInterface) {
  return db.all<{ id: number; bl_color_id: number }>(
    `SELECT id, bl_color_id FROM ${rbColorsTable()} rb_colors WHERE bl_color_id IS NOT NULL`,
  );
}
