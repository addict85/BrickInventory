import type { DbInterface } from '../../../db/database';
import { marketPriceSql } from '../readPort';

/** The histories, and what makes two rows of one belong to the same item (idx_*_price_history_source_day). */
const HISTORIES = {
  set: { table: 'price_history', item: ['set_number', 'condition', 'currency_code', 'source'] },
  part: { table: 'part_price_history', item: ['part_number', 'color_id', 'condition', 'currency_code', 'source'] },
  fig: { table: 'minifig_price_history', item: ['fig_number', 'condition', 'currency_code', 'source', 'estimated'] },
} as const;
export type HistoryKind = keyof typeof HISTORIES;
export const HISTORY_KINDS = Object.keys(HISTORIES) as HistoryKind[];

const utcDay = (at: string) => `((${at}) AT TIME ZONE 'UTC')::date`;

export async function oldestPrice(db: DbInterface, kind: HistoryKind): Promise<Date | null> {
  const r = await db.get<{ at: Date | null }>(`SELECT min(recorded_at) AS at FROM ${HISTORIES[kind].table}`);
  return r?.at ?? null;
}

/** The start of the week `days` before `now`: older weeks are over, so each is thinned once and as a whole. */
export async function weekBefore(db: DbInterface, now: Date, days: number): Promise<Date> {
  const r = await db.get<{ at: Date }>(`SELECT date_trunc('week', $1::timestamptz - make_interval(days => $2)) AS at`, [
    now,
    days,
  ]);
  return r!.at;
}

/** Deletes the rows recorded in [from, to) that nothing needs: a row stays when it is the last price of its
 * week or of its month (the curve by month reads that one) or when no earlier price exists (the basis of an item
 * without a purchase price). Replacements must hold a price themselves. OFFSET 0 keeps each check one step into
 * the unique index instead of a join over whole histories. */
export async function thinPrices(db: DbInterface, kind: HistoryKind, from: Date, to: Date): Promise<number> {
  const { table, item } = HISTORIES[kind];
  const other = `SELECT 1 FROM ${table} o WHERE ${item.map(c => `o.${c} = h.${c}`).join(' AND ')}
                    AND ${marketPriceSql('o')} IS NOT NULL`;
  const laterWithin = (unit: 'week' | 'month') => {
    const end = `date_trunc('${unit}', h.recorded_at) + interval '1 ${unit}'`;
    return `EXISTS (${other} AND o.recorded_at > h.recorded_at AND o.recorded_at < ${end}
                    AND ${utcDay('o.recorded_at')} BETWEEN ${utcDay('h.recorded_at')} AND ${utcDay(end)} OFFSET 0)`;
  };
  const r = await db.run(
    `DELETE FROM ${table} h
      WHERE h.recorded_at >= $1 AND h.recorded_at < $2
        AND ${laterWithin('week')}
        AND ${laterWithin('month')}
        AND EXISTS (${other} AND ${utcDay('o.recorded_at')} < ${utcDay('h.recorded_at')} OFFSET 0)`,
    [from, to],
  );
  return r.changes ?? 0;
}
