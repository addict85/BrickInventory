/** «Rückgängig» for the CSV imports of parts, minifigures, wishlist and price alerts (src/collection/importJobs.ts
 * journals them). The set import has its own (src/sets/csvImport). */
import { failDomain } from '../infra/errorTexts';
import type { JournalRow } from './repository/importJournal';
import type { CollectionContext } from './context';

/** Long enough to notice a wrong file, short enough that hardly anything was changed by hand on top. */
export const IMPORT_UNDO_WINDOW_MS = 30 * 60_000;

type Outcome = 'removed' | 'reduced' | 'restored';

const sumOf = (rows: { quantity: number | null }[]) => rows.reduce((n, r) => n + (r.quantity ?? 0), 0);

/** A row the run created goes to the trash whole unless copies were added since; otherwise only the run's
 * quantities come off its purchases. */
async function undoHolding(t: CollectionContext, kind: 'part' | 'fig', rows: JournalRow[]): Promise<Outcome> {
  const owner = rows[0]!.owner_id;
  const item = rows[0]!.item;
  const pn = String(item.part_number ?? '');
  const cid = Number(item.color_id);
  const fn = String(item.fig_number ?? '');
  // Every purchase of the item waits here: one booked after counting would be deleted without a trash entry.
  if (kind === 'part') await t.parts.partStillAt(owner, pn, cid, null);
  else await t.minifigs.minifigStillAt(owner, fn, null);
  const held = sumOf(
    kind === 'part'
      ? await t.parts.partAcquisitions([owner], pn, cid)
      : await t.minifigs.minifigAcquisitions([owner], fn),
  );
  if (rows.some(r => r.created) && held <= sumOf(rows)) {
    if (kind === 'part') {
      await t.inventoryTrash.putInTrash('teil', owner, pn, cid);
      await t.inventory.deleteManual('part', owner, [pn, cid]);
    } else {
      // German on purpose: stored trash kind, read by the released app
      await t.inventoryTrash.putInTrash('figur', owner, fn);
      await t.inventory.deleteManual('fig', owner, [fn]);
    }
    return 'removed';
  }
  for (const r of rows)
    if (r.acquisition_id !== null && r.quantity)
      await t.inventory.acquisition.withdraw(kind, r.acquisition_id, [owner], r.quantity);
  return 'reduced';
}

/** The oldest entry of an item says what was there before the run. */
async function undoItem(t: CollectionContext, rows: JournalRow[]): Promise<Outcome> {
  const first = rows[0]!;
  const sn = String(first.item.set_number ?? '');
  const condition = String(first.item.condition ?? 'N');
  switch (first.source) {
    case 'parts_csv':
      return undoHolding(t, 'part', rows);
    case 'minifigs_csv':
      return undoHolding(t, 'fig', rows);
    case 'wanted_csv':
      await t.wanted.removeWantedItem(first.owner_id, sn, condition === 'U' ? 'U' : 'N');
      return 'removed';
    case 'alerts_csv':
      if (first.created) {
        await t.priceAlerts.deleteAlert(first.owner_id, sn, condition);
        return 'removed';
      }
      await t.priceAlerts.restoreAlert(first.owner_id, sn, condition, first.previous);
      return 'restored';
  }
}

/** Takes back the account's last import run within IMPORT_UNDO_WINDOW_MS, in one transaction: a half undone
 * run cannot remain. */
export async function undoCsvImport(k: CollectionContext, uid: number, run: string) {
  const since = new Date(k.clock.now() - IMPORT_UNDO_WINDOW_MS);
  return k.transact(async t => {
    const rows = await t.importJournal.journalOfRun(uid, run, since);
    if (!rows.length) failDomain('conflict', 'csv_import_undo_unavailable');
    const perItem = new Map<string, JournalRow[]>();
    for (const r of rows) {
      const key = `${r.source}|${r.owner_id}|${JSON.stringify(r.item)}`;
      perItem.set(key, [...(perItem.get(key) ?? []), r]);
    }
    const count = { removed: 0, reduced: 0, restored: 0 };
    for (const group of perItem.values()) count[await undoItem(t, group)]++;
    await t.importJournal.forgetRun(uid, run);
    return count;
  });
}
