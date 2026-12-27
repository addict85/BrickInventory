/** Write into a shadow table and swap, all in one transaction: readers keep seeing the
 * old rows until the COMMIT, and an abort at any point leaves them untouched. */
import fs from 'node:fs';
import path from 'node:path';
import { dbConfigFromEnvironment, createDb, type Database } from '../../db/database';
import type { DbInterface } from '../../db/types';
import { type AppConfig, databaseConnection, systemConnection } from '../infra/config';
import { isYes } from '../infra/validate';
import { inSystemContext } from '../infra/accountContext';
import { buildContext } from '../infra/area';
import { DATA_DIR } from '../infra/appPaths';
import { csvFileRows } from '../contract/csvFormat';
import { csvSwap as repo } from '../catalog';
import type { CatalogSyncReadContract } from './readContract';

export type Message = { type: 'progress'; total: number; pct: number; filename: string };

/** The column at `i`; a short row reads as empty. */
const cell = (c: string[], i: number): string => c[i] ?? '';

/** Rows per INSERT: large enough that a million rows take a few hundred statements, small enough that a
 * block of arrays stays a few megabytes. */
export const BLOCK_ROWS = 5000;

/** Within one block a key may appear once only: ON CONFLICT DO UPDATE refuses to touch a row twice in one
 * statement. The later row wins, as it would across blocks; 'ignore' keeps the earlier one. */
function uniqueInBlock(block: unknown[][], columns: string[], conflict: repo.Conflict | undefined): unknown[][] {
  if (!conflict) return block;
  const keyAt = conflict === 'ignore' ? null : conflict.map(c => columns.indexOf(c));
  if (!keyAt) return block;
  const byKey = new Map<string, unknown[]>();
  for (const row of block) byKey.set(JSON.stringify(keyAt.map(i => row[i])), row);
  return byKey.size === block.length ? block : [...byKey.values()];
}

/** Reads the file as a stream and writes it block by block; awaiting each block holds the reading back. */
async function streamInsert(
  file: string,
  mapRow: (columns: string[]) => unknown[],
  insertBlock: (block: unknown[][]) => Promise<void>,
  filename: string,
  report: (m: Message) => void,
) {
  const fileSize = (await fs.promises.stat(file)).size || 1;
  let header = true,
    block: unknown[][] = [],
    total = 0,
    bytesRead = 0,
    lastPct = -1;
  for await (const cols of csvFileRows(file, n => (bytesRead += n))) {
    if (header) {
      header = false;
      continue;
    }
    block.push(mapRow(cols));
    total++;
    if (block.length >= BLOCK_ROWS) {
      await insertBlock(block);
      block = [];
      const pct = Math.min(99, Math.round((bytesRead / fileSize) * 100));
      if (pct !== lastPct) {
        lastPct = pct;
        report({ type: 'progress', total, pct, filename });
      }
    }
  }
  if (block.length > 0) await insertBlock(block);
  return total;
}

interface Swap {
  table: repo.CsvTable;
  filename: string;
  tmp: string;
  cols: string[];
  types: repo.ColumnType[];
  conflict?: repo.Conflict;
  mapRow: (c: string[]) => unknown[];
  /** Instead of the swap: rb_sets is reconciled row by row (temporary shadow, upsert). */
  reconcile?: (tx: DbInterface, shadow: string, cols: string[]) => Promise<void>;
}

// One transaction holds the snapshot for the whole file. That is the price for "old state or new state,
// nothing in between" without a session lock.
async function importWithSwap(db: Database, report: (m: Message) => void, s: Swap): Promise<number> {
  const k = buildContext({ db }, () => ({}));
  // Reconciling rb_sets asks whether any account holds a set: across account boundaries, so
  // as system role; without an account the runtime role would see no row and delete it.
  const total = await inSystemContext('catalog-import', () =>
    k.transact(async t => {
      await repo.lockTable(t.db, s.table);
      let shadow = `${s.table}_import`;
      if (s.reconcile) await repo.createTempShadow(t.db, s.table, shadow);
      else shadow = await repo.createSwapShadow(t.db, s.table);
      const n = await streamInsert(
        s.tmp,
        s.mapRow,
        block => repo.addBlock(t.db, shadow, s.cols, s.types, uniqueInBlock(block, s.cols, s.conflict), s.conflict),
        s.filename,
        report,
      );
      // An empty file is an error, not an empty catalog.
      if (n === 0) throw new Error(`${s.filename}: 0 rows read — swap cancelled, the previous data stays`);
      if (s.reconcile) await s.reconcile(t.db, shadow, s.cols);
      else await repo.swap(t.db, s.table);
      return n;
    }),
  );
  await repo.maintenance(sql => db.systemPool.query(sql), s.table);
  return total;
}

/** The import process's access, without the server's deadlines: swapping a large
 * catalog table takes longer than a request. Even without a system role, the system access is a
 * pool of its own without a pipeline, like this process's raw pool before. */
export function createImportAccess(config: Readonly<AppConfig>): Database {
  return createDb({
    ...dbConfigFromEnvironment(config),
    pool: { max: 2 },
    system: systemConnection() ?? databaseConnection(),
  });
}

export function createCatalogImports(
  db: Database,
  report: (m: Message) => void,
  l: Pick<CatalogSyncReadContract, 'setCounts'>,
) {
  const swap = (t: Swap) => () => importWithSwap(db, report, t);
  return {
    colors: swap({
      table: 'rb_colors',
      filename: 'colors.csv.gz',
      tmp: path.join(DATA_DIR, 'colors.csv.tmp'),
      // bl_color_id comes from the API, not from the CSV — if written along, it would be
      // empty after every swap.
      cols: ['id', 'name', 'rgb', 'is_trans'],
      types: ['int', 'text', 'text', 'bool'],
      conflict: ['id'],
      mapRow: c => [parseInt(cell(c, 0), 10) || 0, cell(c, 1), cell(c, 2), isYes(cell(c, 3))],
    }),
    part_categories: swap({
      table: 'rb_part_categories',
      filename: 'part_categories.csv.gz',
      tmp: path.join(DATA_DIR, 'part_categories.csv.tmp'),
      cols: ['id', 'name'],
      types: ['int', 'text'],
      conflict: ['id'],
      mapRow: c => [parseInt(cell(c, 0), 10) || 0, cell(c, 1)],
    }),
    parts: swap({
      table: 'rb_parts',
      filename: 'parts.csv.gz',
      tmp: path.join(DATA_DIR, 'parts.csv.tmp'),
      cols: ['part_num', 'name', 'part_cat_id', 'part_img_url'],
      types: ['text', 'text', 'int', 'text'],
      conflict: ['part_num'],
      mapRow: c => [cell(c, 0), cell(c, 1), parseInt(cell(c, 2), 10) || 0, cell(c, 4)],
    }),
    sets: swap({
      table: 'rb_sets',
      filename: 'sets.csv.gz',
      tmp: path.join(DATA_DIR, 'sets.csv.tmp'),
      cols: ['set_num', 'name', 'year', 'theme_id', 'num_parts', 'set_img_url'],
      types: ['text', 'text', 'int', 'int', 'int', 'text'],
      conflict: ['set_num'],
      reconcile: (c, shadow, cols) => repo.syncSets(c, l, shadow, cols),
      mapRow: c => [
        cell(c, 0),
        cell(c, 1),
        parseInt(cell(c, 2), 10) || 0,
        parseInt(cell(c, 3), 10) || 0,
        parseInt(cell(c, 4), 10) || 0,
        cell(c, 5),
      ],
    }),
    inventories: swap({
      table: 'rb_inventories',
      filename: 'inventories.csv.gz',
      tmp: path.join(DATA_DIR, 'inventories.csv.tmp'),
      cols: ['id', 'set_num', 'version'],
      types: ['int', 'text', 'int'],
      conflict: ['id'],
      mapRow: c => [parseInt(cell(c, 0), 10) || 0, cell(c, 2), parseInt(cell(c, 1), 10) || 1],
    }),
    themes: swap({
      table: 'rb_themes',
      filename: 'themes.csv.gz',
      tmp: path.join(DATA_DIR, 'themes.csv.tmp'),
      cols: ['id', 'name', 'parent_id'],
      types: ['int', 'text', 'int'],
      conflict: ['id'],
      mapRow: c => [parseInt(cell(c, 0), 10) || 0, cell(c, 1), cell(c, 2) ? parseInt(cell(c, 2), 10) || null : null],
    }),
    inventory_minifigs: swap({
      table: 'rb_inventory_minifigs',
      filename: 'inventory_minifigs.csv.gz',
      tmp: path.join(DATA_DIR, 'inventory_minifigs.csv.tmp'),
      cols: ['inventory_id', 'fig_num', 'quantity'],
      types: ['int', 'text', 'int'],
      conflict: 'ignore',
      mapRow: c => [parseInt(cell(c, 0), 10) || 0, cell(c, 1), parseInt(cell(c, 2), 10) || 1],
    }),
    inventory_parts: swap({
      table: 'rb_inventory_parts',
      filename: 'inventory_parts.csv.gz',
      tmp: path.join(DATA_DIR, 'inventory_parts.csv.tmp'),
      cols: ['inventory_id', 'part_num', 'color_id', 'quantity', 'is_spare', 'img_url'],
      types: ['int', 'text', 'int', 'int', 'bool', 'text'],
      // isYes(): one interpretation for 't', 'True', '1' …
      mapRow: c => [
        parseInt(cell(c, 0), 10) || 0,
        cell(c, 1),
        parseInt(cell(c, 2), 10) || 0,
        parseInt(cell(c, 3), 10) || 1,
        isYes(cell(c, 4)),
        cell(c, 5),
      ],
    }),
  };
}
