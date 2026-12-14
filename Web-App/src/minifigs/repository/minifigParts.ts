import {
  blJoin,
  blNumberSql,
  setMinifigsTable,
  rbInventoryPartsTable,
  rbPartsTable,
  rbColorsTable,
  blMappingTable,
} from '../../catalog/readPort';
import type { MinifigPart, CatalogRow } from '../rows';
import type { DbInterface } from '../../../db/database';

export function catalogPartsOfMinifig(db: DbInterface, figNumber: string) {
  return db.all<CatalogRow>(
    `SELECT c.part_number, c.color_id, ${blNumberSql('c.part_number')} AS bl_part_number, c.image_url, c.image_local
       FROM set_parts_catalog c ${blJoin('c.part_number', 'part', null)}
      WHERE c.set_number = $1`,
    [figNumber],
  );
}

export function inventoryPartsOfMinifig(db: DbInterface, invId: number) {
  return db.all<MinifigPart>(
    `SELECT ip.part_num AS part_number, COALESCE(m.bl_id, ip.part_num) AS bl_part_number,
            p.name AS part_name, ip.color_id, c.name AS color_name, c.rgb AS color_hex,
            ip.is_spare, ip.quantity
       FROM ${rbInventoryPartsTable()} ip
       LEFT JOIN ${rbPartsTable()}  p ON p.part_num = ip.part_num
       LEFT JOIN ${rbColorsTable()} c ON c.id       = ip.color_id
       LEFT JOIN ${blMappingTable()} m ON m.type = 'part' AND m.rb_id = ip.part_num
      WHERE ip.inventory_id = $1`,
    [invId],
  );
}

export function setWithMinifig(db: DbInterface, figNumber: string) {
  return db.get<{ set_number: string }>(
    `SELECT set_number FROM ${setMinifigsTable()} set_minifigs WHERE fig_number=$1 LIMIT 1`,
    [figNumber],
  );
}
