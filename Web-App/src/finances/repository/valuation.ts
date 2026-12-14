import type { DbInterface } from '../../../db/database';
import { catalogCacheTable } from '../../catalog/readPort';

/** The numbers carry the version suffix. */
export function catalogFeatures(db: DbInterface, setNumbers: string[]) {
  return db.all<{ set_number: string; is_gear: boolean; bl_type: string | null; fetched_at: Date | null }>(
    `SELECT set_number, is_gear, bl_type, fetched_at FROM ${catalogCacheTable()} catalog_cache WHERE set_number = ANY($1)`,
    [setNumbers],
  );
}
