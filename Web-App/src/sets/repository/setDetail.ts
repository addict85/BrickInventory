import type { DbInterface, Hit } from '../../../db/database';
import { quantityScalar, setsTable } from '../../inventory/readPort';
import {
  blJoin,
  blNumberSql,
  setMasterJoin,
  SET,
  rbInventoryPartsTable,
  minifigsCatalogTable,
  rbPartsTable,
  rbColorsTable,
  blMappingTable,
  catalogCacheTable,
  rbSetsTable,
  rbInventoriesTable,
  rbInventoryMinifigsTable,
  rbThemesTable,
  setCatalogTable,
} from '../../catalog/readPort';
import type { CatalogPart, ListedPart, SetMaster } from '../rows';

/** Details from rb_sets, image and figures from set_catalog (0108). A placeholder
 * "Set …" only says that some account captured the number. */
export function setMaster(db: DbInterface, setNumber: string) {
  return db.get<SetMaster>(
    `SELECT ${SET.name} AS name, ${SET.year} AS year, ${SET.theme} AS theme,
           ${SET.parts} AS pieces, ${SET.minifigs} AS minifigs, c.image_url, c.image_local,
           ${SET.name} = 'Set ' || rs.set_num AND ${SET.year} IS NULL AND ${SET.theme} IS NULL
             AND ${SET.parts} IS NULL AS placeholder,
           rs.source = 'api' AS captured
      FROM (SELECT $1::text AS nr) x
      ${setMasterJoin('x.nr')}
      LEFT JOIN ${setCatalogTable()} c ON c.set_number = x.nr
     WHERE rs.set_num IS NOT NULL`,
    [setNumber],
  );
}

/** For the barcode answer, so that a set the catalog knows needs no Rebrickable call: Rebrickable's
 * image first as its API would answer, the figures also from the CSV inventory. */
export function setCatalog(db: DbInterface, setNumber: string) {
  return db.get<SetMaster>(
    `SELECT ${SET.name} AS name, c.image_local, COALESCE(NULLIF(rs.set_img_url, ''), c.image_url) AS image_url,
           ${SET.year} AS year, ${SET.parts} AS pieces, ${SET.theme} AS theme,
           COALESCE(${SET.minifigs},
             (SELECT CASE WHEN COUNT(i.id) > 0 THEN COALESCE(SUM(m.quantity), 0)::int END
                FROM ${rbInventoriesTable()} i LEFT JOIN ${rbInventoryMinifigsTable()} m ON m.inventory_id = i.id
               WHERE i.id = (SELECT n.id FROM ${rbInventoriesTable()} n WHERE n.set_num = rs.set_num
                              ORDER BY n.version DESC LIMIT 1))) AS minifigs,
           ${SET.name} = 'Set ' || rs.set_num AND ${SET.year} IS NULL AS placeholder
      FROM ${rbSetsTable()} rs LEFT JOIN ${rbThemesTable()} rt ON rt.id = rs.theme_id
      LEFT JOIN ${setCatalogTable()} c ON c.set_number = rs.set_num
     WHERE rs.set_num = $1`,
    [setNumber],
  );
}

/** Numbers that were already asked for (catalog_cache); the name is in rb_sets. */
export function catalogCacheByNumber(db: DbInterface, setNumber: string) {
  return db.get<{ set_number: string; name: string | null }>(
    `SELECT cc.set_number, rs.name FROM ${catalogCacheTable()} cc
      LEFT JOIN ${rbSetsTable()} rs ON rs.set_num = cc.set_number WHERE cc.set_number = $1`,
    [setNumber],
  );
}

export function catalogPartsForSet(db: DbInterface, setNumber: string) {
  return db.all<CatalogPart>(
    `SELECT c.part_number, c.color_id, ${blNumberSql('c.part_number')} AS bl_part_number,
            c.part_name, c.color_name, c.color_hex, c.image_url, c.image_local,
            c.quantity AS total_quantity, c.is_spare
       FROM set_parts_catalog c
       ${blJoin('c.part_number', 'part', null)}
      WHERE c.set_number = $1`,
    [setNumber],
  );
}

export function inventoryPartsForSet(db: DbInterface, invId: number) {
  return db.all<ListedPart>(
    `SELECT ip.part_num AS part_number, ip.color_id, ip.quantity AS total_quantity, ip.is_spare,
              COALESCE(m.bl_id, ip.part_num) AS bl_part_number,
              p.name AS part_name, p.part_img_url AS rb_image_url,
              c.name AS color_name, c.rgb AS color_hex, c.bl_color_id
         FROM ${rbInventoryPartsTable()} ip
         LEFT JOIN ${rbPartsTable()}      p ON p.part_num = ip.part_num
         LEFT JOIN ${rbColorsTable()}     c ON c.id       = ip.color_id
         LEFT JOIN ${blMappingTable()}  m ON m.type = 'part' AND m.rb_id = ip.part_num
        WHERE ip.inventory_id = $1
          AND NOT ip.is_spare`,
    [invId],
  );
}

export function inventoryMinifigsForSet(db: DbInterface, invId: number) {
  return db.all<{ fig_number: string; fig_name: string | null; quantity: number; image_url: string | null }>(
    `SELECT ip.part_num AS fig_number, ip.quantity, COALESCE(mc.fig_name, ip.part_num) AS fig_name, mc.image_url
         FROM ${rbInventoryPartsTable()} ip
         LEFT JOIN ${minifigsCatalogTable()} mc ON mc.fig_number = ip.part_num
        WHERE ip.inventory_id = $1 AND ip.part_num LIKE 'fig-%'`,
    [invId],
  );
}

export function setInScope(db: DbInterface, setNumber: string, scope: number[]) {
  return db.get<Hit>(`SELECT 1 AS hit FROM ${setsTable()} sets WHERE set_number = $1 AND user_id = ANY($2) LIMIT 1`, [
    setNumber,
    scope,
  ]);
}

export function setsWithQuantity(db: DbInterface, uid: number) {
  return db.all<{ set_number: string; quantity: number }>(
    `SELECT s.set_number, ${quantityScalar('s')} AS quantity FROM ${setsTable()} s WHERE s.user_id=$1 ORDER BY s.set_number ASC`,
    [uid],
  );
}

export function setOfAccount(db: DbInterface, uid: number, setNumber: string) {
  return db.get<Hit>(`SELECT 1 AS ok FROM ${setsTable()} sets WHERE user_id = $1 AND set_number = $2`, [
    uid,
    setNumber,
  ]);
}

export function insertInstruction(
  db: DbInterface,
  uid: number,
  setNumber: string,
  path: string,
  description: string | null,
  localPath: string,
  bytes: number,
) {
  return db.run(
    `INSERT INTO instructions (user_id,set_number,url,description,local_path,file_bytes)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
    [uid, setNumber, path, description, localPath, bytes],
  );
}

/** The rows of a set that comes back from the trash, as its entry held them. */
export async function restoreInstructions(db: DbInterface, rows: Record<string, unknown>[]): Promise<void> {
  const columns = 'id, user_id, set_number, url, description, local_path, downloaded_at, file_bytes';
  await db.run(
    `INSERT INTO instructions (${columns})
     SELECT ${columns} FROM jsonb_populate_recordset(NULL::instructions, $1::jsonb)`,
    [JSON.stringify(rows)],
  );
}

/** The account's own uploads and voucher PDFs (migration 0290). */
export async function uploadedBytes(db: DbInterface, uid: number): Promise<number> {
  return Number((await db.get<{ n: string }>('SELECT upload_bytes_own($1) AS n', [uid]))?.n ?? 0);
}

/** Every account's uploads and voucher PDFs, through the owner's function (migration 0252). */
export async function uploadBytesTotal(db: DbInterface): Promise<number> {
  return Number((await db.get<{ n: string }>('SELECT upload_bytes_total() AS n'))?.n ?? 0);
}

export function unmeasuredUploads(db: DbInterface, limit: number) {
  return db.all<{ id: number; local_path: string }>(
    `SELECT id, local_path FROM instructions
      WHERE file_bytes IS NULL AND local_path LIKE '/data/uploads/%' ORDER BY id LIMIT $1`,
    [limit],
  );
}

export function setUploadBytes(db: DbInterface, id: number, bytes: number) {
  return db.run('UPDATE instructions SET file_bytes = $2 WHERE id = $1', [id, bytes]);
}

export function instructionPath(db: DbInterface, id: number, uid: number) {
  return db.get<{ local_path: string | null }>('SELECT local_path FROM instructions WHERE id = $1 AND user_id = $2', [
    id,
    uid,
  ]);
}

export function deleteInstructionRow(db: DbInterface, id: number, uid: number) {
  return db.run('DELETE FROM instructions WHERE id = $1 AND user_id = $2', [id, uid]);
}
