/** The inventory's side of the finances' read model (src/finances/readModel.ts): the SQL on
 * sets, parts, minifigs and their acquisitions stays with the area that owns these tables. */
import type { DbInterface } from '../../../db/database';
import { averageOver, purchasePriceColumns, purchasePriceIn } from './moneySql';
import { heldSetsChanges, quantityFrom, quantityJoin, setQuantityJoin, subsetFrom } from '../readPort';
import {
  blJoin,
  blNumberSql,
  partViewJoin,
  minifigViewJoin,
  setMasterJoin,
  PART,
  MINIFIG,
  SET,
  setCatalogTable,
} from '../../catalog/readPort';
import type {
  EntryState,
  HeldSet,
  HoldingsReadModel,
  ItemKey,
  ManualEntry,
  ManualMinifig,
  ManualPart,
  PriceSpace,
  SetEntryRow,
  StateRow,
  ValuedSet,
} from '../../finances/readModel';

/** One row per set across all accounts: two accounts with the same set would otherwise count twice. */
function setsWithEntries(db: DbInterface, uids: number[], only?: string[]) {
  return db.all<HeldSet>(
    `SELECT s.set_number, ${SET.name} AS name, ${SET.year} AS year,
            COALESCE(SUM(a.total_qty), 0)::int AS quantity,
            c.image_local, c.image_url, MIN(s.added_at) AS added_at,
            COALESCE(SUM(a.acq_count), 0)::int  AS acq_count,
            COALESCE(SUM(a.used_count), 0)::int AS used_count
     FROM sets s
     LEFT JOIN ${setCatalogTable()} c ON c.set_number = s.set_number
     ${setMasterJoin('s.set_number')}
     LEFT JOIN (
       SELECT user_id, set_number,
              SUM(quantity) AS total_qty,
              COUNT(*)                                AS acq_count,
              COUNT(*) FILTER (WHERE condition = 'U')  AS used_count
       FROM set_acquisitions WHERE user_id = ANY($1) GROUP BY user_id, set_number
     ) a ON a.user_id = s.user_id AND a.set_number = s.set_number
     WHERE s.user_id = ANY($1) AND ($2::text[] IS NULL OR s.set_number = ANY($2))
     GROUP BY s.set_number, rs.name, rs.year, c.image_local, c.image_url`,
    [uids, only ?? null],
  );
}

/** `id` as second sort criterion: two acquisitions can carry the same timestamp. */
function loadSetEntries(db: DbInterface, uids: number[], currency: string, only?: string[]) {
  return db.all<SetEntryRow>(
    `SELECT id, user_id, set_number, quantity,
            ${purchasePriceColumns('purchase_price', '$2')},
            currency, price_estimated,
            COALESCE(condition, 'N') AS condition, created_at
       FROM set_acquisitions e
      WHERE user_id = ANY($1) AND ($3::text[] IS NULL OR set_number = ANY($3))
      ORDER BY created_at ASC, id ASC`,
    [uids, currency, only ?? null],
  );
}

/** Purchase price and condition are stored in the acquisitions. */
function setsToValuation(db: DbInterface, uids: number[]) {
  return db.all<ValuedSet>(
    `SELECT s.user_id, s.set_number, ${SET.name} AS name, ${SET.year} AS year,
            ${quantityFrom('sm', 0)}::int AS quantity,
            c.image_local, c.image_url, s.added_at
       FROM sets s
       LEFT JOIN ${setCatalogTable()} c ON c.set_number = s.set_number
       ${setMasterJoin('s.set_number')}
       ${setQuantityJoin('s', 'sm', '= ANY($1)')}
      WHERE s.user_id = ANY($1)`,
    [uids],
  );
}

function manualEntries(db: DbInterface, kind: 'part' | 'fig', uids: number[], currency: string) {
  return db.all<ManualEntry>(
    kind === 'part'
      ? `SELECT id, user_id, part_number, color_id, quantity,
              ${purchasePriceColumns('unit_price', '$2')}, currency, price_estimated,
              COALESCE(condition,'N') AS condition, created_at
         FROM part_acquisitions e WHERE user_id = ANY($1) ORDER BY created_at ASC, id ASC`
      : `SELECT id, user_id, fig_number, quantity,
              ${purchasePriceColumns('unit_price', '$2')}, currency, price_estimated,
              COALESCE(condition,'N') AS condition, created_at
         FROM minifig_acquisitions e WHERE user_id = ANY($1) ORDER BY created_at ASC, id ASC`,
    [uids, currency],
  );
}

function manualMinifigsToValuation(db: DbInterface, uids: number[]) {
  return db.all<ManualMinifig>(
    `
    SELECT m.id, m.user_id, m.set_number, m.fig_number,
           ${blNumberSql('m.fig_number', 'blzf')} AS bl_fig_number,
           ${subsetFrom('m', 'fig')} AS quantity,
           m.source, m.storage_id,
           ${MINIFIG.name} AS fig_name, ${MINIFIG.image} AS image_url, ${MINIFIG.imageFile} AS image_local
      FROM minifigs m
      ${quantityJoin('m', 'fig', 'tm', '= ANY($1)')}
      ${blJoin('m.fig_number', 'fig', 'm.user_id', 'blzf')}
      ${minifigViewJoin('m.user_id', 'm.fig_number')}
     WHERE m.user_id = ANY($1) AND m.source='manual'`,
    [uids],
  );
}

function manualPartsToValuation(db: DbInterface, uids: number[]) {
  return db.all<ManualPart>(
    `
    SELECT p.id, p.user_id, p.set_number, p.part_number,
           ${blNumberSql('p.part_number')} AS bl_part_number,
           p.color_id,
           ${subsetFrom('p', 'part')} AS quantity,
           p.source,
           p.storage_id, p.added_at,
           ${PART.name} AS part_name, ${PART.category} AS category_name,
           ${PART.colorName} AS color_name, ${PART.colorHex} AS color_hex,
           ${PART.image} AS image_url, ${PART.imageFile} AS image_local
      FROM parts p
      ${quantityJoin('p', 'part', 'tm', '= ANY($1)')}
      ${blJoin('p.part_number', 'part', 'p.user_id')}
      ${partViewJoin('p.user_id', 'p.part_number', 'p.color_id')}
     WHERE p.user_id = ANY($1) AND p.source = 'manual'`,
    [uids],
  );
}

function setEntriesToValue(db: DbInterface, userId: number, setNumber: string) {
  return db.all<{ quantity: number; condition: string | null }>(
    'SELECT quantity, condition FROM set_acquisitions WHERE user_id = $1 AND set_number = $2',
    [userId, setNumber],
  );
}

function setStateCounter(db: DbInterface, uids: number[], setNumber: string) {
  return db.get<{ acq_count: number; used_count: number }>(
    `SELECT COUNT(a.id)::int                                   AS acq_count,
            (COUNT(a.id) FILTER (WHERE a.condition='U'))::int  AS used_count
       FROM sets s LEFT JOIN set_acquisitions a
         ON a.user_id = s.user_id AND a.set_number = s.set_number
      WHERE s.user_id = ANY($1) AND s.set_number=$2`,
    [uids, setNumber],
  );
}

function partEntryState(db: DbInterface, userId: number, partNumber: string, colorId: number) {
  return db.get<EntryState>(
    `SELECT MAX(CASE WHEN condition='U' THEN 1 ELSE 0 END) AS any_used, COUNT(*)::int AS cnt
       FROM part_acquisitions WHERE user_id=$1 AND part_number=$2 AND color_id=$3`,
    [userId, partNumber, colorId],
  );
}

function minifigEntryState(db: DbInterface, userId: number, figNumber: string) {
  return db.get<EntryState>(
    `SELECT MAX(CASE WHEN condition='U' THEN 1 ELSE 0 END) AS any_used, COUNT(*)::int AS cnt
       FROM minifig_acquisitions WHERE user_id=$1 AND fig_number=$2`,
    [userId, figNumber],
  );
}

async function ownedSetNumbers(db: DbInterface, uids: number[]) {
  const rows = await db.all<{ set_number: string }>('SELECT DISTINCT set_number FROM sets WHERE user_id = ANY($1)', [
    uids,
  ]);
  return rows.map(r => r.set_number);
}

function inventoryPlaces(db: DbInterface) {
  return db.all<PriceSpace>('SELECT DISTINCT user_id, set_number FROM sets');
}

function recordedStates(db: DbInterface, userId: number, setNumbers: string[]) {
  return db.all<StateRow>(
    `SELECT set_number, COALESCE(condition,'N') AS c
       FROM set_acquisitions WHERE user_id = $1 AND set_number = ANY($2)
      GROUP BY set_number, COALESCE(condition,'N')`,
    [userId, setNumbers],
  );
}

/** In a household the OLDEST acquisition counts, the same measure as within one account. */
function firstPurchaseForSet(db: DbInterface, uids: number[], setNumber: string, currency: string) {
  return db.get<{ purchase_price: number | null; added_day: string }>(
    `SELECT a.purchase_price AS purchase_price,
            to_char(COALESCE(a.created_at, s.added_at), 'YYYY-MM-DD') AS added_day
       FROM sets s
       LEFT JOIN LATERAL (
         SELECT ${purchasePriceIn('purchase_price', '$3')} AS purchase_price, created_at FROM set_acquisitions e
          WHERE user_id = s.user_id AND set_number = s.set_number
          ORDER BY created_at ASC, id ASC LIMIT 1
       ) a ON true
      WHERE s.user_id = ANY($1) AND s.set_number=$2
      ORDER BY COALESCE(a.created_at, s.added_at) ASC LIMIT 1`,
    [uids, setNumber, currency],
  );
}

/** Condensed over ALL household owners: the same quantity weighting as the household valuation. */
function purchaseAverageForSet(db: DbInterface, uids: number[], setNumber: string, currency: string) {
  return db.all<{ condition: string; avg_purchase: number | null; qty: number }>(
    `SELECT condition, ${averageOver('k')} AS avg_purchase, SUM(quantity)::int AS qty
       FROM (SELECT condition, quantity, ${purchasePriceIn('purchase_price', '$3')} AS k
               FROM set_acquisitions x
              WHERE user_id = ANY($1) AND set_number = $2) e
      GROUP BY condition`,
    [uids, setNumber, currency],
  );
}

function purchaseAveragesOfItem(db: DbInterface, key: ItemKey, uids: number[], currency: string) {
  const [table, where, values] =
    key.kind === 'part'
      ? ['part_acquisitions', 'part_number = $3 AND color_id = $4', [key.number, key.color]]
      : ['minifig_acquisitions', 'fig_number = $3', [key.number]];
  return db.all<{ condition: string; avg_purchase: number | null }>(
    `SELECT condition, ${averageOver('k')} AS avg_purchase
       FROM (SELECT condition, quantity, ${purchasePriceIn('unit_price', '$2')} AS k
               FROM ${table} x
              WHERE user_id = ANY($1) AND ${where}) e
      GROUP BY condition`,
    [uids, currency, ...values],
  );
}

/** Bound to one connection or transaction. */
export const financeReadModel = (db: DbInterface): HoldingsReadModel => ({
  heldSetsChanges: uids => heldSetsChanges(db, uids),
  setsWithEntries: (uids, only) => setsWithEntries(db, uids, only),
  loadSetEntries: (uids, currency, only) => loadSetEntries(db, uids, currency, only),
  setsToValuation: uids => setsToValuation(db, uids),
  manualEntries: (kind, uids, currency) => manualEntries(db, kind, uids, currency),
  manualMinifigsToValuation: uids => manualMinifigsToValuation(db, uids),
  manualPartsToValuation: uids => manualPartsToValuation(db, uids),
  setEntriesToValue: (userId, setNumber) => setEntriesToValue(db, userId, setNumber),
  setStateCounter: (uids, setNumber) => setStateCounter(db, uids, setNumber),
  partEntryState: (userId, partNumber, colorId) => partEntryState(db, userId, partNumber, colorId),
  minifigEntryState: (userId, figNumber) => minifigEntryState(db, userId, figNumber),
  ownedSetNumbers: uids => ownedSetNumbers(db, uids),
  inventoryPlaces: () => inventoryPlaces(db),
  recordedStates: (userId, setNumbers) => recordedStates(db, userId, setNumbers),
  firstPurchaseForSet: (uids, setNumber, currency) => firstPurchaseForSet(db, uids, setNumber, currency),
  purchaseAverageForSet: (uids, setNumber, currency) => purchaseAverageForSet(db, uids, setNumber, currency),
  purchaseAveragesOfItem: (key, uids, currency) => purchaseAveragesOfItem(db, key, uids, currency),
});
