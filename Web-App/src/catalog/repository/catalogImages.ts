import type { DbInterface } from '../../../db/database';

/** Writes only what is missing. Via rb_sets so that a missing set_catalog row
 * arises without violating the foreign key; an unknown set stays out. */
export async function rememberSetImageLocal(
  db: DbInterface,
  setNumber: string,
  local: string,
  source: string | null = null,
): Promise<void> {
  await db.run(
    `INSERT INTO set_catalog (set_number, image_local, image_url)
     SELECT rs.set_num, $1, $3 FROM rb_sets rs WHERE rs.set_num = $2
     ON CONFLICT (set_number) DO UPDATE SET
       image_local = COALESCE(set_catalog.image_local, EXCLUDED.image_local),
       image_url = COALESCE(set_catalog.image_url, EXCLUDED.image_url), updated_at = NOW()
     WHERE set_catalog.image_local IS NULL
        OR (set_catalog.image_url IS NULL AND EXCLUDED.image_url IS NOT NULL)`,
    [local, setNumber, source],
  );
}

/** Only gaps in a capture row ('api'): what the Rebrickable CSV lists stays. */
export async function fillSetGaps(
  db: DbInterface,
  setNumber: string,
  i: {
    name?: string | null;
    year?: number | null;
    theme?: string | null;
    pieces?: number | null;
    minifigs?: number | null;
  },
): Promise<void> {
  await db.run(
    `UPDATE rb_sets SET name = CASE WHEN name IS NULL OR name = 'Set ' || set_num THEN COALESCE($1, name) ELSE name END,
            year = COALESCE(year, $2), num_parts = COALESCE(num_parts, $4),
            theme_id = COALESCE(theme_id, (SELECT t.id FROM rb_themes t WHERE t.name = $3
                                            ORDER BY t.parent_id NULLS FIRST, t.id LIMIT 1))
      WHERE set_num = $5 AND source = 'api'`,
    [i.name ?? null, i.year ?? null, i.theme ?? null, i.pieces ?? null, setNumber],
  );
  await db.run('UPDATE set_catalog SET minifigs = COALESCE(minifigs, $1) WHERE set_number = $2', [
    i.minifigs ?? null,
    setNumber,
  ]);
}

/** Overwriting — that is the purpose. */
export async function replacePartColorsImage(
  db: DbInterface,
  partNumber: string,
  colorId: number,
  url: string,
): Promise<void> {
  await db.run(
    `
    INSERT INTO part_color_catalog (part_number, color_id, image_url)
    VALUES ($1, $2, $3)
    ON CONFLICT (part_number, color_id) DO UPDATE
      SET image_url = EXCLUDED.image_url, updated_at = NOW()`,
    [partNumber, colorId, url],
  );
}

/** An unrecoverable image is cleared here: the UIs fall back
 * to the CDN address. */
export const CATALOGS_WITH_IMAGE = ['part_color_catalog', 'minifigs_catalog', 'set_catalog'] as const;
export function forgetLocalImage(db: DbInterface, catalog: (typeof CATALOGS_WITH_IMAGE)[number], imageLocal: string) {
  return db.run(`UPDATE ${catalog} SET image_local=NULL WHERE image_local=$1`, [imageLocal]);
}
