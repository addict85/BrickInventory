/** One place for part, minifig and "delete everything", so every path puts the
 * same rows in the trash. */
import type { IfMatch } from '../inventory';
import type { CollectionContext } from './context';

/** With If-Match the delete confirms the checked version on the locked row, in its own transaction. */
export async function deletePart(
  k: CollectionContext,
  owner: number,
  pn: string,
  cid: number,
  ifMatch: IfMatch | null = null,
): Promise<number | null> {
  return k.parts.guardedPartWrite(owner, pn, cid, ifMatch, null, seen =>
    k.transact(async t => {
      await t.parts.partStillAt(owner, pn, cid, seen);
      const id = await t.inventoryTrash.putInTrash('teil', owner, pn, cid);
      const r = await t.inventory.deleteManual('part', owner, [pn, cid]);
      return r.changes === 0 ? null : id;
    }),
  );
}

export async function deleteMinifig(
  k: CollectionContext,
  owner: number,
  fn: string,
  ifMatch: IfMatch | null = null,
): Promise<number | null> {
  return k.minifigs.guardedMinifigWrite(owner, fn, ifMatch, null, seen =>
    k.transact(async t => {
      await t.minifigs.minifigStillAt(owner, fn, seen);
      // biome-ignore lint/plugin/german-names: stored trash kind, read by the released app
      const id = await t.inventoryTrash.putInTrash('figur', owner, fn);
      const r = await t.inventory.deleteManual('fig', owner, [fn]);
      return r.changes === 0 ? null : id;
    }),
  );
}

/** Only the account's OWN, never the viewing scope. One transaction: an abort halfway (deadline, lost
 * connection) would leave half the collection in the trash and half in place. Each item still gets its
 * own trash entry (a savepoint each), so each can be restored on its own. */
export async function deleteEverythingOwn(k: CollectionContext, uid: number) {
  return k.transact(async t => {
    const sets = await t.sets.setsOfAccount(uid);
    const parts = await t.inventory.manual.partsOfAccount(uid);
    const minifigs = await t.inventory.manual.minifigsOfAccount(uid);
    const trash: number[] = [];
    const n = { sets: 0, parts: 0, minifigs: 0 };
    for (const s of sets) {
      const ids = await t.sets.deleteSet([uid], s.set_number);
      if (ids) {
        trash.push(...ids);
        n.sets++;
      }
    }
    for (const p of parts) {
      const id = await deletePart(t, uid, p.part_number, p.color_id);
      if (id !== null) {
        trash.push(id);
        n.parts++;
      }
    }
    for (const f of minifigs) {
      const id = await deleteMinifig(t, uid, f.fig_number);
      if (id !== null) {
        trash.push(id);
        n.minifigs++;
      }
    }
    return { ...n, trash };
  });
}
