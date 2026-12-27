import type { DbInterface } from '../../../db/database';
import { marketPriceSql } from '../readPort';

/** Which price histories the curve reads: sets by number, parts by BrickLink number and
 * color, figures by number and whether the price is an estimate. */
export interface CurveKeys {
  sets: string[];
  partNumbers: string[];
  partColors: number[];
  figNumbers: string[];
  figEstimated: boolean[];
}

/** One item in one condition: its price per day or month, oldest first. A day can stand in it twice, because
 * rows are kept per UTC day; the later one counts. */
export interface HistorySeries {
  kind: 'set' | 'part' | 'fig';
  number: string;
  color: number;
  estimated: boolean;
  condition: 'N' | 'U';
  /** Where the item's history begins. */
  first_day: string;
  first_price: number;
  points: [bucket: string, lastDay: string, price: number][];
}

/** The three histories: what an item's row must match, and the keys asked for. Each has a unique index of
 * exactly these columns, condition, currency and the UTC day (idx_*_price_history_day), so an item's first,
 * last or n-th day is one step into it. */
const HISTORIES = [
  {
    keys: `SELECT DISTINCT 'set'::text AS kind, nr AS number, 0 AS color, FALSE AS estimated FROM unnest($2::text[]) AS n(nr)`,
    table: 'price_history',
    match: 'h.set_number = k.number',
  },
  {
    keys: `SELECT DISTINCT 'part'::text AS kind, nr AS number, color, FALSE AS estimated
             FROM unnest($3::text[], $4::int[]) AS n(nr, color)`,
    table: 'part_price_history',
    match: 'h.part_number = k.number AND h.color_id = k.color',
  },
  {
    keys: `SELECT DISTINCT 'fig'::text AS kind, nr AS number, 0 AS color, est AS estimated
             FROM unnest($5::text[], $6::bool[]) AS n(nr, est)`,
    table: 'minifig_price_history',
    match: 'h.fig_number = k.number AND h.estimated = k.estimated',
  },
] as const;

const UTC_DAY = `(h.recorded_at AT TIME ZONE 'UTC')::date`;
const PRICE = marketPriceSql('h');
const utcDay = (at: string) => `((${at}) AT TIME ZONE 'UTC')::date`;

/** One branch per history: `select` FROM the keys in both conditions, `h` its rows with a price. */
const perHistory = (select: (rows: string) => string) =>
  HISTORIES.map(({ keys, table, match }) =>
    select(`FROM (${keys}) k CROSS JOIN (VALUES ('N'), ('U')) AS c(condition)`).replaceAll(
      '%rows%',
      `FROM ${table} h WHERE ${match} AND h.condition = c.condition AND h.currency_code = $1 AND ${PRICE} IS NOT NULL`,
    ),
  ).join('\n UNION ALL ');

const ITEM = 'k.kind, k.number, k.color, k.estimated, c.condition';
/** The window's start for the index as well as to the minute: days are stored in UTC. */
const since = (days: number | null) =>
  days === null
    ? ''
    : `AND h.recorded_at >= NOW() - make_interval(days => $7) AND ${UTC_DAY} >= ${utcDay('NOW() - make_interval(days => $7)')}`;

/** Per item its first price, then one lookup per month from there to now: the rows in between, one a day over
 * years, are never read. */
const monthsSql = (days: number | null) =>
  perHistory(
    from => `SELECT ${ITEM}, to_char(f.recorded_at, 'YYYY-MM-DD') AS first_day, f.price::float8 AS first_price, p.points
  ${from}
 CROSS JOIN LATERAL (SELECT h.recorded_at, ${PRICE} AS price %rows% ${since(days)} ORDER BY ${UTC_DAY} LIMIT 1) f
 CROSS JOIN LATERAL (
   SELECT json_agg(json_build_array(to_char(m.month, 'YYYY-MM'), to_char(l.recorded_at, 'YYYY-MM-DD'), l.price::float8)
                   ORDER BY m.month) AS points
     FROM generate_series(date_trunc('month', f.recorded_at), NOW(), interval '1 month') AS m(month)
    CROSS JOIN LATERAL (
      SELECT h.recorded_at, ${PRICE} AS price %rows% ${since(days)}
         AND ${UTC_DAY} BETWEEN ${utcDay('m.month')} AND ${utcDay("m.month + interval '1 month'")}
         AND h.recorded_at >= m.month AND h.recorded_at < m.month + interval '1 month'
       ORDER BY ${UTC_DAY} DESC LIMIT 1) l) p`,
  );

/** Every row of the window, gathered per item: the planner expects next to nothing in the window, and as a
 * plain join it compares each of its rows with every key, which takes longer than a statement may. */
const daysSql = (days: number | null) =>
  perHistory(
    from => `SELECT ${ITEM}, p.points->0->>0 AS first_day, (p.points->0->>2)::float8 AS first_price, p.points
  ${from}
 CROSS JOIN LATERAL (
   SELECT json_agg(json_build_array(to_char(h.recorded_at, 'YYYY-MM-DD'), to_char(h.recorded_at, 'YYYY-MM-DD'), (${PRICE})::float8)
                   ORDER BY h.recorded_at) AS points %rows% ${since(days)} AND h.recorded_at IS NOT NULL) p
 WHERE p.points IS NOT NULL`,
  );

/** The market prices per item and condition by day or month, across the three history tables. `days` null: the
 * whole history. */
export function historySeries(
  db: DbInterface,
  currency: string,
  keys: CurveKeys,
  resolution: 'day' | 'month',
  days: number | null,
) {
  return db.all<HistorySeries>(resolution === 'month' ? monthsSql(days) : daysSql(days), [
    currency,
    keys.sets,
    keys.partNumbers,
    keys.partColors,
    keys.figNumbers,
    keys.figEstimated,
    ...(days === null ? [] : [days]),
  ]);
}
