/** What one copy of an owned set lacks: stored by the build list, counted in the detail. One list per
 * account and set; the quantity owned does not multiply it. */
import { failDomain } from '../../infra/errorTexts';
import { withVersion } from '../../contract/setNumber';
import * as repo from '../repository/sets';
import type { Input } from '../../contract';
import type { SetsContext } from '../context';

type List = Input<'PUT /api/v2/sets/:setNumber/missing-parts'>;
type Rows = Awaited<ReturnType<SetsContext['inventory']['missingParts']['missingRows']>>;

/** A file's field holds no more than the two lists of a request together. */
const MISSING_ROWS_MAX = 2500;

/** Whose copy: the requester's own, else a sub-account's, by the rule every change to a set follows. */
async function holderOf(sk: SetsContext, uid: number, sn: string): Promise<number | null> {
  const row = await repo.setRowInWriteField(sk.db, await sk.household.writeScope(uid), sn, uid);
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
  return sk.transact(
    async t => {
      // The set may have moved or gone while this request waited for the lock.
      if (!(await t.inventory.missingParts.replaceMissing(owner, sn, missingRowsOf(list))))
        failDomain('not_found', 'set_not_found');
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
