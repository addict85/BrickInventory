import { cursorBatches } from '../../../db/cursor';
import { storages, quantitySumSql, acquisitionDaySql, setsTable, setAcquisitionsTable } from '../../inventory/readPort';
import type { DbInterface, Row } from '../../../db/database';
import { setMasterJoin, SET, setCatalogTable } from '../../catalog/readPort';
import { LOCKS } from '../../infra/lockNamespaces';
import { lockForTransaction } from '../../../db/txLock';
import { sharedInstructionsTable } from '../../instructions/readPort';
export {
  SET_KEY_LENGTH,
  VALUE_KEY_LENGTH,
  filteredSetNumbers,
  setCount,
  setKeyColumns,
  setList,
  setSortKey,
  valueSortKey,
} from './setList';

/** The own account wins if several accounts hold the set. */
export function setInScope(db: DbInterface, ids: number[], setNumber: string, viewerId: number) {
  return db.get<{ set_number: string; user_id: number }>(
    `SELECT set_number, user_id FROM ${setsTable()} sets
      WHERE user_id = ANY($1) AND set_number = $2
      -- The own account wins when several accounts hold the same set: the detail view
      -- shows the own row, not a sibling account's.
      ORDER BY (user_id = $3) DESC
      LIMIT 1`,
    [ids, setNumber, viewerId],
  );
}

export function setEntriesNewestFirst(dbh: DbInterface, userId: number, setNumber: string) {
  return dbh.all<{ id: number; quantity: number; created_at: Date }>(
    `SELECT id, quantity, created_at FROM ${setAcquisitionsTable()} set_acquisitions WHERE user_id=$1 AND set_number=$2 ORDER BY created_at DESC, id DESC`,
    [userId, setNumber],
  );
}

/** The whole row, for the trash: restoring writes it back column by column. */
export async function setEntryAsJson(dbh: DbInterface, id: number) {
  return (
    await dbh.get<{ z: Record<string, unknown> }>(
      `SELECT to_jsonb(t) AS z FROM ${setAcquisitionsTable()} t WHERE id = $1`,
      [id],
    )
  )?.z;
}

export async function setEntriesAsJson(dbh: DbInterface, userId: number, setNumber: string) {
  return (
    await dbh.all<{ z: Record<string, unknown> }>(
      `SELECT to_jsonb(t) AS z FROM ${setAcquisitionsTable()} t WHERE user_id = $1 AND set_number = $2 ORDER BY created_at DESC, id DESC`,
      [userId, setNumber],
    )
  ).map(r => r.z);
}

export function setRowOfAccount(db: DbInterface, userId: number, setNumber: string) {
  return db.get<{ id: number }>(`SELECT id FROM ${setsTable()} sets WHERE user_id = $1 AND set_number = $2`, [
    userId,
    setNumber,
  ]);
}

/** Per set number, then like every other change of this inventory (db/txLock.ts); until the end of the transaction. */
export async function lockSetForAdd(tx: DbInterface, setNumber: string, owner: number) {
  await lockForTransaction(tx, LOCKS.SET_ADD, setNumber);
  await lockForTransaction(tx, LOCKS.INVENTORY, `${owner}|${setNumber}`);
}

export function entriesWithoutPriceForSet(db: DbInterface, userId: number, setNumber: string) {
  return db.all<{ id: number; condition: string | null }>(
    `SELECT id, condition FROM ${setAcquisitionsTable()} set_acquisitions WHERE user_id = $1 AND set_number = $2 AND purchase_price IS NULL ORDER BY id`,
    [userId, setNumber],
  );
}

export function setRowInWriteField(db: DbInterface, wids: number[], setNumber: string, uid: number) {
  return db.get<{ id: number; user_id: number }>(
    `SELECT id, user_id FROM ${setsTable()} sets WHERE user_id = ANY($1) AND set_number=$2
      ORDER BY (user_id = $3) DESC, id ASC LIMIT 1`,
    [wids, setNumber, uid],
  );
}

export function stateNewestSetEntry(db: DbInterface, ownerId: number, setNumber: string) {
  return db.get<{ condition: string | null }>(
    `SELECT condition FROM ${setAcquisitionsTable()} set_acquisitions
          WHERE user_id=$1 AND set_number=$2
          ORDER BY created_at DESC, id DESC LIMIT 1`,
    [ownerId, setNumber],
  );
}

export async function setQuantity(
  dbh: Pick<DbInterface, 'get'>,
  accounts: 'one' | 'scope',
  ids: number | number[],
  setNumber: string,
): Promise<number> {
  return (await dbh.get<{ q: number }>(quantitySumSql(accounts), [ids, setNumber]))?.q ?? 0;
}

// One row per acquisition, so that purchase price, condition and date come back
// 1:1 on re-import.
const SETS_CSV_SQL = `
  SELECT s.set_number,
         -- From the acquisitions only: every set row has one (migration 0032). The LEFT JOIN
         -- keeps an export alive in an unexpected state; COALESCE to 0, because an empty
         -- field would mean "unknown", not "no copies" (as quantityFrom in src/inventory/readPort.ts).
         COALESCE(a.quantity, 0) AS quantity,
         a.purchase_price AS purchase_price,
         COALESCE(a.condition, 'N') AS condition,
         CASE WHEN a.id IS NULL THEN ''
              ELSE TO_CHAR(${acquisitionDaySql('a')}, 'YYYY-MM-DD') END AS acquired_at,
         -- Once per set: on the line of its first purchase, the one an import creates the set from.
         ROW_NUMBER() OVER (PARTITION BY s.set_number ORDER BY a.created_at ASC, a.id ASC) = 1 AS first_line
    FROM ${setsTable()} s
    LEFT JOIN ${setAcquisitionsTable()} a
           ON a.user_id = s.user_id AND a.set_number = s.set_number
   WHERE s.user_id = $1
   ORDER BY s.set_number ASC, a.created_at ASC, a.id ASC`;

/** In batches through a cursor: inside a transaction. */
export function setsCsvBatches(db: DbInterface, uid: number) {
  return cursorBatches<Record<string, unknown>>(db, SETS_CSV_SQL, [uid]);
}

interface InstructionBase {
  id: number;
  set_number: string;
  url: string;
  description: string | null;
  local_path: string | null;
}

export function sharedInstructions(db: DbInterface, setNumbers: string[], uids: number[]) {
  return db.all<InstructionBase & { fetched_at: Date | null }>(
    `SELECT si.* FROM ${sharedInstructionsTable()} si
                WHERE si.set_number = ANY($1)
                  AND EXISTS (SELECT 1 FROM ${setsTable()} s
                              WHERE s.set_number = si.set_number AND s.user_id = ANY($2))`,
    [setNumbers, uids],
  );
}

type OwnInstruction = InstructionBase & { user_id: number; downloaded_at: Date | null };

/** What a set's answer shows of an own instruction; file_bytes only books the upload quota. */
const OWN_INSTRUCTION_COLUMNS = 'id, user_id, set_number, url, description, local_path, downloaded_at';

export function ownInstructions(db: DbInterface, uids: number[], setNumbers: string[]) {
  return db.all<OwnInstruction>(
    `SELECT ${OWN_INSTRUCTION_COLUMNS} FROM instructions WHERE user_id = ANY($1) AND set_number = ANY($2)`,
    [uids, setNumbers],
  );
}

export function setEntryMetrics(db: DbInterface, uids: number[], setNumber: string) {
  return db.get<{
    acq_count: number;
    used_count: number;
    max_purchase_price: number | null;
    avg_purchase_price: number | null;
    purchase_total: number | null;
  }>(
    "SELECT COUNT(*)::int AS acq_count, (COUNT(*) FILTER (WHERE condition='U'))::int AS used_count," +
      ' MAX(purchase_price) AS max_purchase_price,' +
      ' SUM(purchase_price * quantity) FILTER (WHERE purchase_price IS NOT NULL)::numeric' +
      '   / NULLIF(SUM(quantity) FILTER (WHERE purchase_price IS NOT NULL), 0) AS avg_purchase_price,' +
      ' ROUND(SUM(purchase_price * quantity) FILTER (WHERE purchase_price IS NOT NULL)::numeric' +
      '   / NULLIF(SUM(quantity) FILTER (WHERE purchase_price IS NOT NULL), 0) * SUM(quantity), 2) AS purchase_total' +
      ` FROM ${setAcquisitionsTable()} set_acquisitions WHERE user_id = ANY($1) AND set_number=$2`,
    [uids, setNumber],
  );
}

/** The own row wins. */
export function setDetailRow(db: DbInterface, uids: number[], setNumber: string, own: number | undefined) {
  return db.get<
    Row<{
      id: number;
      user_id: number;
      set_number: string;
      added_at: Date | null;
      updated_at: Date | null;
      storage_id: number | null;
      name: string | null;
      year: number | null;
      theme: string | null;
      pieces: number | null;
      minifigs: number | null;
      image_url: string | null;
      image_local: string | null;
      quantity: number;
      storage: string | null;
      owner_ids: number[] | null;
    }>
  >(
    `SELECT s.id, s.user_id, s.set_number, s.added_at, s.updated_at, s.storage_id,
              -- Both lists written out, no s.*: it would bring a second name column and make the
              -- reference ambiguous (see setsFrom above).
              ${SET.name} AS name, ${SET.year} AS year, ${SET.theme} AS theme, ${SET.parts} AS pieces,
              ${SET.minifigs} AS minifigs, c.image_url, c.image_local,
              -- Total quantity in view, from the acquisitions; the JOIN on sets keeps it to
              -- accounts that really hold the set.
              (SELECT COALESCE(SUM(a.quantity),0)::int
                 FROM ${setAcquisitionsTable()} a
                 JOIN ${setsTable()} b ON b.user_id = a.user_id AND b.set_number = a.set_number
                WHERE a.user_id = ANY($1) AND a.set_number = s.set_number) AS quantity,
              -- And the storage name across the view; the row only carries storage_id, which no
              -- client reads.
              (SELECT NULLIF(string_agg(DISTINCT lo.name, ', '), '')
                 FROM ${setsTable()} d
                 JOIN ${storages()} lo ON lo.id = d.storage_id
                WHERE d.user_id = ANY($1) AND d.set_number = s.set_number) AS storage,
              -- Owners as in readSets(); attachOwners() turns them into badges.
              (SELECT array_agg(DISTINCT e.user_id ORDER BY e.user_id)
                 FROM ${setsTable()} e WHERE e.user_id = ANY($1) AND e.set_number = s.set_number) AS owner_ids
         FROM ${setsTable()} s
         LEFT JOIN ${setCatalogTable()} c ON c.set_number = s.set_number
         ${setMasterJoin('s.set_number')}
        WHERE s.user_id = ANY($1) AND s.set_number = $2
        ORDER BY (s.user_id = $3) DESC, s.id ASC
        LIMIT 1`,
    [uids, setNumber, own],
  );
}

export function ownInstructionsForSet(db: DbInterface, uids: number[], setNumber: string) {
  return db.all<OwnInstruction>(
    `SELECT ${OWN_INSTRUCTION_COLUMNS} FROM instructions WHERE user_id = ANY($1) AND set_number = $2`,
    [uids, setNumber],
  );
}

/** Holds the rows until the end: a purchase moved in from another account waits at its foreign key, instead
 * of landing between the copy for the trash and the delete. */
export function lockedOwnersOfSet(tx: DbInterface, uids: number[], setNumber: string) {
  return tx.all<{ user_id: number }>(
    `SELECT user_id FROM ${setsTable()} sets WHERE user_id = ANY($1) AND set_number = $2 ORDER BY user_id FOR UPDATE`,
    [uids, setNumber],
  );
}
