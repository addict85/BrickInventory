import type { DbInterface } from '../../../db/database';
import { blJoin, blNumberSql } from '../../catalog/readPort';
import type { EntryRow } from '../../inventory/readPort';
import type { Columns } from '../../../db/rows';
import { minifigAcquisitionsTable, minifigsTable } from '../../inventory/readPort';

/** The BrickLink number sits on the minifig (bl_mapping), not on the instance. */

export function manualMinifigRow(db: DbInterface, uid: number, figNumber: string): Promise<{ id: number } | undefined> {
  return db.get<Columns<'minifigs', 'id'>>(
    `SELECT id FROM ${minifigsTable()} minifigs WHERE user_id=$1 AND fig_number=$2 AND source='manual'`,
    [uid, figNumber],
  );
}

export function minifigRowWithCondition(db: DbInterface, uid: number, figNumber: string) {
  return db.get<{ id: number; bl_fig_number: string | null; condition: string | null; version: string }>(
    `SELECT m.id, m.version::text AS version, ${blNumberSql('m.fig_number', 'z')} AS bl_fig_number,
            (SELECT a.condition FROM ${minifigAcquisitionsTable()} a
              WHERE a.user_id = m.user_id AND a.fig_number = m.fig_number
              ORDER BY a.created_at DESC, a.id DESC LIMIT 1) AS condition
       FROM ${minifigsTable()} m
       ${blJoin('m.fig_number', 'fig', 'm.user_id', 'z')}
      WHERE m.user_id=$1 AND m.fig_number=$2 AND m.source='manual'`,
    [uid, figNumber],
  );
}

/** Holds the row until the caller's transaction ends: every write path moves the version through a
 * trigger on this row, so it waits here instead of landing between an If-Match check and the write. */
export function lockedMinifigVersion(db: DbInterface, uid: number, figNumber: string) {
  return db.get<{ version: string }>(
    `SELECT version::text AS version FROM ${minifigsTable()} minifigs WHERE user_id=$1 AND fig_number=$2 AND source='manual' FOR UPDATE`,
    [uid, figNumber],
  );
}

export function minifigAcquisitions(db: DbInterface, uids: number[], figNumber: string) {
  return db.all<EntryRow>(
    `SELECT a.id, a.quantity, a.unit_price,
            COALESCE(a.condition, 'N') AS condition, a.price_estimated, a.currency,
            a.created_at, a.user_id AS owner_user_id
     FROM ${minifigAcquisitionsTable()} a
     WHERE a.user_id = ANY($1) AND a.fig_number=$2
     ORDER BY a.created_at ASC, a.id ASC`,
    [uids, figNumber],
  );
}
