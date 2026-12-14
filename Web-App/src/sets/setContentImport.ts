import { errorMessage } from '../infra/error';
import type { SetsContext } from './context';
import { log } from '../infra/log';

/** Catalog and inventory in one transaction; throws on errors, the job then retries. */
export async function importMinifigs(k: SetsContext, setNumber: string, userId: number): Promise<number> {
  const { minifigs, fromSource } = await k.catalogSync.loadSetMinifigs(setNumber);
  if (!minifigs.length) return 0;
  const numbers = minifigs.map(f => f.fig_number);
  await k.transact(async t => {
    await t.inventory.setContent.enterMinifigs(userId, setNumber, numbers);
    await t.catalogSync.rememberSetMinifigs(setNumber, minifigs, fromSource);
  });
  log.info(`[minifigs] ${setNumber}: ${minifigs.length} imported`);
  return minifigs.length;
}

/** In one transaction, so that an error never leaves a set without parts. */
/** `count` is part kinds (rows), `pieces` their quantities: "4 parts imported" for 36 pieces read wrong. */
export async function importParts(
  k: SetsContext,
  setNumber: string,
  userId: number,
): Promise<{ count: number; pieces: number }> {
  const loaded = await k.catalogSync.loadSetParts(setNumber);
  if (!loaded) return { count: 0, pieces: 0 };
  const { n, rows } = loaded;
  const parts = rows.map(row => row.partNumber),
    colors = rows.map(row => row.colorId);
  for (let attempt = 1; ; attempt++) {
    try {
      await k.transact(async t => {
        await t.inventory.setContent.enterParts(userId, n, parts, colors);
        await t.catalogSync.rememberSetParts(n, rows);
      });
      break;
    } catch (e) {
      // The fixed order makes deadlocks rare, but does not rule them out entirely.
      if (!errorMessage(e)?.includes('deadlock') || attempt >= 3) throw e;
      log.warn(`[parts] deadlock at ${n}, attempt ${attempt}/3`);
      await new Promise(r => setTimeout(r, 200 * attempt));
    }
  }
  await k.catalogSync.enqueueSetPartImages(n, rows);
  log.info(`[parts] ${n}: ${rows.length} imported`);
  // Spare parts are not part of the set's piece count, as in the catalog.
  return { count: rows.length, pieces: rows.reduce((sum, row) => sum + (row.isSpare ? 0 : row.quantity), 0) };
}
