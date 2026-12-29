import type { DbInterface } from '../../../db/database';
import type { BlKind } from '../readPort';
import { rbColorsTable, rbPartsTable } from '../readPort';

/** Brick Owl's numbers (BOID) in bl_mapping, beside BrickLink's. A row that only knows the BOID has no
 * `fetched_at`, so the catalog still looks up its BrickLink number (repository/blMapping.ts). */

/** By Rebrickable number, the row's own key. `replace` false only fills what has none. */
export async function writeBoIds(db: DbInterface, kind: BlKind, rbIds: string[], boIds: string[], replace: boolean) {
  await db.run(
    `INSERT INTO bl_mapping (type, rb_id, bo_id, bo_checked_at, fetched_at)
     SELECT $1, r, b, NOW(), NULL FROM unnest($2::text[], $3::text[]) AS x(r, b)
     ON CONFLICT (type, rb_id) DO UPDATE SET bo_id = EXCLUDED.bo_id, bo_checked_at = NOW()
      WHERE bl_mapping.bo_id IS NULL OR ($4 AND bl_mapping.bo_id <> EXCLUDED.bo_id)`,
    [kind, rbIds, boIds, replace],
  );
}

/** By BrickLink number, only where nothing is known yet. A Rebrickable part whose BrickLink number was never
 * looked up is left out: the same number can name another part there, and its price would be a wrong one. */
export async function writeBoIdsByBlNumber(db: DbInterface, kind: BlKind, blIds: string[], boIds: string[]) {
  await db.run(
    `UPDATE bl_mapping m SET bo_id = x.b, bo_checked_at = NOW()
       FROM unnest($2::text[], $3::text[]) AS x(n, b)
      WHERE m.type = $1 AND m.bl_id = x.n AND m.bo_id IS NULL`,
    [kind, blIds, boIds],
  );
  await db.run(
    `INSERT INTO bl_mapping (type, rb_id, bo_id, bo_checked_at, fetched_at)
     SELECT $1, x.n, x.b, NOW(), NULL FROM unnest($2::text[], $3::text[]) AS x(n, b)
      WHERE NOT EXISTS (SELECT 1 FROM bl_mapping m WHERE m.type = $1 AND m.bl_id = x.n)
        AND (EXISTS (SELECT 1 FROM bl_mapping m WHERE m.type = $1 AND m.rb_id = x.n)
             OR NOT EXISTS (SELECT 1 FROM ${rbPartsTable()} p WHERE $1 = 'part' AND p.part_num = x.n))
     ON CONFLICT (type, rb_id) DO UPDATE SET bo_id = EXCLUDED.bo_id, bo_checked_at = NOW()
      WHERE bl_mapping.bo_id IS NULL AND bl_mapping.bl_id IS NULL AND bl_mapping.fetched_at IS NOT NULL`,
    [kind, blIds, boIds],
  );
}

/** Colours: Brick Owl names BrickLink's colour numbers, the catalog knows Rebrickable's for them. */
export async function writeBoColors(db: DbInterface, blColors: number[], boColors: number[]) {
  await db.run(
    `INSERT INTO bl_mapping (type, rb_id, bl_id, bo_id, bo_checked_at)
     SELECT DISTINCT ON (c.id) 'color', c.id::text, x.bl::text, x.bo::text, NOW()
       FROM unnest($1::int[], $2::int[]) AS x(bl, bo) JOIN ${rbColorsTable()} c ON c.bl_color_id = x.bl
      ORDER BY c.id, x.bo
     ON CONFLICT (type, rb_id) DO UPDATE SET bl_id = EXCLUDED.bl_id, bo_id = EXCLUDED.bo_id, bo_checked_at = NOW()
      WHERE (bl_mapping.bl_id, bl_mapping.bo_id) IS DISTINCT FROM (EXCLUDED.bl_id, EXCLUDED.bo_id)`,
    [blColors, boColors],
  );
}

/** The BOID for a number a price is kept under: BrickLink's for a part, for sets and figures either one. A part's
 * own Rebrickable number only counts when BrickLink has no other for it. */
export async function boidOf(db: DbInterface, kind: BlKind, number: string): Promise<string | null> {
  const r = await db.get<{ bo_id: string | null }>(
    `SELECT bo_id FROM bl_mapping
      WHERE type = $1 AND bo_id IS NOT NULL
        AND (bl_id = $2 OR (rb_id = $2 AND (bl_id IS NULL OR type <> 'part')))
      ORDER BY (rb_id = $2) DESC, rb_id LIMIT 1`,
    [kind, number],
  );
  return r?.bo_id ?? null;
}

export async function boColorOf(db: DbInterface, blColor: number): Promise<string | null> {
  const r = await db.get<{ bo_id: string | null }>(
    `SELECT bo_id FROM bl_mapping WHERE type = 'color' AND bl_id = $1 AND bo_id IS NOT NULL ORDER BY rb_id LIMIT 1`,
    [String(blColor)],
  );
  return r?.bo_id ?? null;
}

/** Notes a set or figure without a BOID, so the job looks it up; parts all have a row already.
 * @returns whether that look-up is still to come */
export async function wantBoid(db: DbInterface, kind: BlKind, number: string): Promise<boolean> {
  await db.run(
    `INSERT INTO bl_mapping (type, rb_id, fetched_at) SELECT $1, $2, NULL
      WHERE NOT EXISTS (SELECT 1 FROM bl_mapping WHERE type = $1 AND bl_id = $2) ON CONFLICT DO NOTHING`,
    [kind, number],
  );
  const r = await db.get<{ open: boolean }>(
    `SELECT bool_and(bo_checked_at IS NULL) AS open FROM bl_mapping WHERE type = $1 AND (rb_id = $2 OR bl_id = $2)`,
    [kind, number],
  );
  return r?.open === true;
}

/** Rows without a BOID: never asked first, then those whose answer is older than `days`. */
export function withoutBoid(db: DbInterface, days: number, limit: number) {
  return db.all<{ type: BlKind; rb_id: string; bl_id: string | null; bl_known: boolean }>(
    `SELECT type, rb_id, bl_id, fetched_at IS NOT NULL AS bl_known FROM bl_mapping
      WHERE bo_id IS NULL AND type <> 'color'
        AND (bo_checked_at IS NULL OR bo_checked_at < NOW() - make_interval(days => $1))
      ORDER BY bo_checked_at NULLS FIRST, (type = 'part'), rb_id LIMIT $2`,
    [days, limit],
  );
}

/** A complete list was read: what it did not name counts as asked. */
export async function boidsListed(db: DbInterface): Promise<void> {
  await db.run("UPDATE bl_mapping SET bo_checked_at = NOW() WHERE bo_id IS NULL AND type <> 'color'");
}

/** Looked up without a hit: holds back the next question. */
export async function boidChecked(db: DbInterface, kind: BlKind, rbId: string): Promise<void> {
  await db.run('UPDATE bl_mapping SET bo_checked_at = NOW() WHERE type = $1 AND rb_id = $2', [kind, rbId]);
}
