/** One place for part, minifig and "delete everything", so every path puts the
 * same rows in the trash. */
import { inventoryKey } from '../../db/txLock';
import type { IfMatch } from '../inventory';
import type { CollectionContext } from './context';

/** Under the inventory lock like every purchase: one booked beside the delete would otherwise stay behind without
 * its item, in no list and in no trash entry. With If-Match the delete confirms the checked version on the
 * locked row, in its own transaction. */
export async function deletePart(
  k: CollectionContext,
  owner: number,
  pn: string,
  cid: number,
  ifMatch: IfMatch | null = null,
): Promise<number | null> {
  return k.parts.guardedPartWrite(owner, pn, cid, ifMatch, null, seen =>
    k.transact(
      async t => {
        await t.parts.partStillAt(owner, pn, cid, seen);
        const id = await t.inventoryTrash.putInTrash('teil', owner, pn, cid);
        const r = await t.inventory.deleteManual('part', owner, [pn, cid]);
        return r.changes === 0 ? null : id;
      },
      { locks: [{ account: owner, key: inventoryKey('part', [pn, cid]) }] },
    ),
  );
}

export async function deleteMinifig(
  k: CollectionContext,
  owner: number,
  fn: string,
  ifMatch: IfMatch | null = null,
): Promise<number | null> {
  return k.minifigs.guardedMinifigWrite(owner, fn, ifMatch, null, seen =>
    k.transact(
      async t => {
        await t.minifigs.minifigStillAt(owner, fn, seen);
        // German on purpose: stored trash kind, read by the released app
        const id = await t.inventoryTrash.putInTrash('figur', owner, fn);
        const r = await t.inventory.deleteManual('fig', owner, [fn]);
        return r.changes === 0 ? null : id;
      },
      { locks: [{ account: owner, key: inventoryKey('fig', [fn]) }] },
    ),
  );
}

/** Only the account's OWN, never the viewing scope. One transaction: an abort halfway (deadline, lost
 * connection) would leave half the collection in the trash and half in place. Set-based in the
 * inventory (trashEverything), so a large collection costs a few statements, not one per item. */
export async function deleteEverythingOwn(k: CollectionContext, uid: number) {
  return k.transact(t => t.inventoryTrash.trashEverything(uid));
}
