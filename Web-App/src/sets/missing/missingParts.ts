/** What one copy of an owned set lacks: stored by the build list, counted in the detail. One list per
 * account and set; the quantity owned does not multiply it. */
import { failDomain } from '../../infra/errorTexts';
import { withVersion } from '../../contract/setNumber';
import * as repo from '../repository/sets';
import { catalogPartsForSet, inventoryMinifigsForSet, inventoryPartsForSet } from '../repository/setDetail';
import type { Input } from '../../contract';
import type { SetsContext } from '../context';

type List = Input<'PUT /api/v2/sets/:setNumber/missing-parts'>;
type Rows = Awaited<ReturnType<SetsContext['inventory']['missingParts']['missingRows']>>;

/** A file's field holds no more than the two lists of a request together. */
const MISSING_ROWS_MAX = 2500;

/** Whose copy: the requester's own, else a sub-account's, by the rule every change to a set follows. */
async function holderOf(sk: SetsContext, uid: number, sn: string): Promise<number | null> {
  const row = await repo.setRowInWriteScope(sk.db, await sk.household.writeScope(uid), sn, uid);
  return row ? Number(row.user_id) : null;
}

function answer(sn: string, owned: boolean, rows: Rows) {
  return {
    set_number: sn,
    owned,
    missing_total: rows.reduce((n, r) => n + r.quantity, 0),
    parts: rows
      .filter(r => r.kind === 'part')
      .map(r => ({ part_number: r.number, color_id: r.color_id, quantity: r.quantity })),
    minifigs: rows.filter(r => r.kind === 'minifig').map(r => ({ fig_number: r.number, quantity: r.quantity })),
  };
}

/** Rows as stored, from the lists a client sends. */
const missingRowsOf = (l: List): Rows => [
  ...l.parts.map(p => ({ kind: 'part' as const, number: p.part_number, color_id: p.color_id, quantity: p.quantity })),
  ...l.minifigs.map(m => ({ kind: 'minifig' as const, number: m.fig_number, color_id: 0, quantity: m.quantity })),
];

const rowKey = (r: { kind: string; number: string; color_id: number }) => `${r.kind}|${r.number}|${r.color_id}`;

/** Several rows of one source add up: a part can stand in it more than once. */
function summed(rows: { key: string; n: number }[]): Map<string, number> {
  const sum = new Map<string, number>();
  for (const { key, n } of rows) sum.set(key, (sum.get(key) ?? 0) + n);
  return sum;
}
const partCount = (r: { part_number: string; color_id: number; total_quantity: unknown }) => ({
  key: rowKey({ kind: 'part', number: r.part_number, color_id: r.color_id }),
  n: Number(r.total_quantity) || 0,
});
const figCount = (r: { fig_number: string; quantity?: number | null }) => ({
  key: rowKey({ kind: 'minifig', number: r.fig_number, color_id: 0 }),
  n: Number(r.quantity) || 1,
});

/** How many of each a copy has, from the catalogs that feed the build list; where both know a row, the larger. */
async function quantitiesInSet(sk: SetsContext, sn: string): Promise<Map<string, number>> {
  const inventory = await sk.catalog.newestInventory(sn);
  const sources = [
    inventory ? (await inventoryPartsForSet(sk.db, inventory)).map(partCount) : [],
    (await catalogPartsForSet(sk.db, sn)).filter(r => !r.is_spare).map(partCount),
    inventory ? (await inventoryMinifigsForSet(sk.db, inventory)).map(figCount) : [],
    (await sk.catalogSync.minifigsFromCatalog(sn)).map(figCount),
  ];
  const most = new Map<string, number>();
  for (const [key, n] of sources.flatMap(rows => [...summed(rows)])) most.set(key, Math.max(n, most.get(key) ?? 0));
  return most;
}

/** Nobody lacks more than the set has: a client that counts wrongly would otherwise make an order list too
 * long. Cut and not refused, since a list waiting offline would be lost; a row no catalog knows stays. */
export async function boundedMissing(sk: SetsContext, sn: string, rows: Rows): Promise<Rows> {
  if (!rows.length) return rows;
  const most = await quantitiesInSet(sk, sn);
  return rows.map(r => ({ ...r, quantity: Math.min(r.quantity, most.get(rowKey(r)) || r.quantity) }));
}

/** A set nobody in the write scope holds is no error: the build list opens for it as well. */
export async function readMissingParts(sk: SetsContext, uid: number, raw: string) {
  const sn = withVersion(raw);
  const owner = await holderOf(sk, uid, sn);
  return answer(sn, owner !== null, owner === null ? [] : await sk.inventory.missingParts.missingRows(owner, sn));
}

export async function writeMissingParts(sk: SetsContext, uid: number, raw: string, list: List) {
  const sn = withVersion(raw);
  const owner = await holderOf(sk, uid, sn);
  if (owner === null) failDomain('not_found', 'set_not_found');
  const rows = await boundedMissing(sk, sn, missingRowsOf(list));
  return sk.transact(
    async t => {
      // The set may have moved or gone while this request waited for the lock.
      if (!(await t.inventory.missingParts.replaceMissing(owner, sn, rows))) failDomain('not_found', 'set_not_found');
      return answer(sn, true, await t.inventory.missingParts.missingRows(owner, sn));
    },
    { locks: [{ account: owner, key: sn }] },
  );
}

/** The list as one CSV field, so that an export carries it on the set's line: `3001:5*2 fig-000123*1`. */
export const missingAsText = (rows: Rows) =>
  rows.map(r => `${r.number}${r.kind === 'part' ? `:${r.color_id}` : ''}*${r.quantity}`).join(' ');

/** The reverse for an import. An entry it cannot read is left out: a damaged one costs that entry, not the set. */
export function missingFromText(text: string): Rows {
  const rows: Rows = [];
  for (const entry of text.split(/\s+/)) {
    const m = /^([^\s:*]{1,64})(?::(\d{1,6}))?\*([1-9]\d{0,4})$/.exec(entry);
    if (m)
      rows.push({
        kind: m[2] ? 'part' : 'minifig',
        number: m[1]!,
        color_id: Number(m[2] ?? 0),
        quantity: Number(m[3]),
      });
    if (rows.length >= MISSING_ROWS_MAX) break;
  }
  return rows;
}
