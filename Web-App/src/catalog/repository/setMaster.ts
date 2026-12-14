import type { DbInterface, Hit } from '../../../db/database';

/** Existing values stay where the new fetch delivers nothing. Name, year, theme
 * and parts go to rb_sets, but only into a capture row ('api'):
 * what the Rebrickable CSV lists is not overwritten by a single fetch. */
export function rememberSetCatalog(
  dbh: DbInterface,
  setNumber: string,
  name: string | null,
  year: number | null,
  theme: string | null,
  pieces: number | null,
  minifigs: number | null,
  imageUrl: string | null,
  localImage: string | null,
  themeId: number | null = null,
) {
  // One statement: the set_catalog row sees the rb_sets row from the same one.
  return dbh.run(
    `WITH stamm AS (
                    INSERT INTO rb_sets (set_num, name, year, theme_id, num_parts, source)
                    VALUES ($1, COALESCE($2, 'Set ' || $1), $3,
                            COALESCE($6, (SELECT t.id FROM rb_themes t WHERE t.name = $4
                                           ORDER BY t.parent_id NULLS FIRST, t.id LIMIT 1)), $5, 'api')
                    ON CONFLICT (set_num) DO UPDATE SET
                      name = COALESCE($2, rb_sets.name), year = COALESCE($3, rb_sets.year),
                      theme_id = COALESCE(EXCLUDED.theme_id, rb_sets.theme_id),
                      num_parts = COALESCE($5, rb_sets.num_parts)
                    WHERE rb_sets.source = 'api')
                  INSERT INTO set_catalog (set_number, minifigs, image_url, image_local) VALUES ($1, $7, $8, $9)
                  ON CONFLICT (set_number) DO UPDATE SET
                    minifigs = COALESCE($7, set_catalog.minifigs),
                    image_url = COALESCE($8, set_catalog.image_url),
                    image_local = COALESCE($9, set_catalog.image_local), updated_at = NOW()`,
    [setNumber, name, year, theme, pieces, themeId, minifigs, imageUrl, localImage],
  );
}

const PLACEHOLDER_SQL =
  "(rs.name = 'Set ' || rs.set_num AND rs.year IS NULL AND rs.theme_id IS NULL AND rs.num_parts IS NULL)";

/** Created without network: the placeholder makes the set readable until the job fetches the catalog.
 * If rb_sets already knows the set (CSV), its row stays. The image address is known without network
 * (CSV row, else the CDN address from the set number), so the new tile shows its image at once
 * through the proxy instead of waiting for the job. */
export async function rememberCatalogPlaceholder(dbh: DbInterface, setNumber: string, cdnImageUrl: string) {
  await dbh.run(
    "INSERT INTO rb_sets (set_num, name, source) VALUES ($1, 'Set ' || $1, 'api') ON CONFLICT (set_num) DO NOTHING",
    [setNumber],
  );
  await dbh.run(
    `INSERT INTO set_catalog (set_number, image_url)
     SELECT $1, COALESCE((SELECT NULLIF(set_img_url, '') FROM rb_sets WHERE set_num = $1), $2)
     ON CONFLICT (set_number) DO UPDATE SET image_url = COALESCE(set_catalog.image_url, EXCLUDED.image_url)`,
    [setNumber, cdnImageUrl],
  );
  return catalogStatus(dbh, setNumber);
}

export function catalogStatus(dbh: DbInterface, setNumber: string) {
  return dbh.get<{ name: string | null; image_local: string | null; minifigs: number | null; placeholder: boolean }>(
    `SELECT rs.name, c.image_local, c.minifigs, ${PLACEHOLDER_SQL} AS placeholder
       FROM rb_sets rs LEFT JOIN set_catalog c ON c.set_number = rs.set_num
      WHERE rs.set_num = $1`,
    [setNumber],
  );
}

/** Rebrickable's CSV lists the set: no API call needed to know the number. */
export function rebrickableListed(db: DbInterface, setNumber: string) {
  return db.get<Hit>(`SELECT 1 AS da FROM rb_sets WHERE set_num = $1 AND source = 'csv'`, [setNumber]);
}

export function csvLoaded(db: DbInterface) {
  return db.get<Hit>(`SELECT 1 AS da FROM rb_sets WHERE source = 'csv' LIMIT 1`);
}

/** Brickset's image only where neither Rebrickable's CSV nor an earlier fetch has one. */
export function imageWhereMissing(db: DbInterface, setNumber: string, imageUrl: string) {
  return db.run(
    `INSERT INTO set_catalog (set_number, image_url)
     SELECT $1, $2 WHERE EXISTS (SELECT 1 FROM rb_sets WHERE set_num = $1 AND COALESCE(set_img_url, '') = '')
     ON CONFLICT (set_number) DO UPDATE SET image_url = COALESCE(set_catalog.image_url, EXCLUDED.image_url)`,
    [setNumber, imageUrl],
  );
}

/** The capture row of a number nobody holds any more would show the set twice in the catalog. */
export function dropCaptureRow(db: DbInterface, setNumber: string) {
  return db.run(`DELETE FROM rb_sets WHERE set_num = $1 AND source = 'api'`, [setNumber]);
}
