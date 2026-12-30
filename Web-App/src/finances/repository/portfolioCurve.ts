import type { DbInterface } from '../../../db/database';
import { FROM_CHOSEN, marketPriceSql } from '../readPort';

/** Which price histories the curve reads: sets by number, parts by BrickLink number and
 * color, figures by number and whether the price is an estimate. */
export interface CurveKeys {
  sets: string[];
  partNumbers: string[];
  partColors: number[];
  figNumbers: string[];
  figEstimated: boolean[];
}

/** Recorded days, oldest first, and in step with them the prices. A day can stand twice, because rows are
 * kept per UTC day; the later one counts. */
export interface Points {
  days: string[];
  prices: number[];
}

/** One item in one condition at one price service: its points in the window, and the first price it holds. */
export interface HistorySeries extends Points {
  kind: 'set' | 'part' | 'fig';
  number: string;
  color: number;
  estimated: boolean;
  condition: 'N' | 'U';
  /** From the price service in use; the other one's rows are what was recorded before a switch. */
  chosen: boolean;
  first_day: string;
  first_price: number;
}

/** The last price of every month, and beside it every price of the last week. */
export interface MonthSeries extends HistorySeries {
  recent: Points;
}

/** The three histories: what an item's row must match, and the keys asked for. Each has a unique index of
 * exactly these columns, condition, currency, service and the UTC day (idx_*_price_history_source_day), so an item's first
 * day of a window is one step into it. */
const HISTORIES = [
  {
    keys: `SELECT DISTINCT 'set'::text AS kind, nr AS number, 0 AS color, FALSE AS estimated FROM unnest($2::text[]) AS n(nr)`,
    table: 'price_history',
    match: `k.kind = 'set' AND r.set_number = k.number`,
  },
  {
    keys: `SELECT DISTINCT 'part'::text AS kind, nr AS number, color, FALSE AS estimated
             FROM unnest($3::text[], $4::int[]) AS n(nr, color)`,
    table: 'part_price_history',
    match: `k.kind = 'part' AND r.part_number = k.number AND r.color_id = k.color`,
  },
  {
    keys: `SELECT DISTINCT 'fig'::text AS kind, nr AS number, 0 AS color, est AS estimated
             FROM unnest($5::text[], $6::bool[]) AS n(nr, est)`,
    table: 'minifig_price_history',
    match: `k.kind = 'fig' AND r.fig_number = k.number AND r.estimated = h.estimated`,
  },
] as const;

const PRICE = marketPriceSql('r');
const UTC_DAY = `(r.recorded_at AT TIME ZONE 'UTC')::date`;
/** The start of the window `$7`; the index holds UTC days, so a history is asked for both. */
const START = 'NOW() - make_interval(days => $7)';
const IN_WINDOW = `r.recorded_at >= ${START} AND ${UTC_DAY} >= ((${START}) AT TIME ZONE 'UTC')::date`;

/** The held items `k` with their rows `h` in price_curves (migration 0314), one per price service. Where one service
 * knows a figure's price the other may only have an estimate from its parts, so before a switch either counts. */
const CURVES = `(${HISTORIES.map(h => h.keys).join(' UNION ALL ')}) k
  JOIN price_curves h ON h.kind = k.kind AND h.number = k.number AND h.color_id = k.color
                     AND (h.estimated = k.estimated OR NOT h.${FROM_CHOSEN}) AND h.currency_code = $1`;
const ITEM = `k.kind, k.number, k.color, k.estimated, h.condition, h.${FROM_CHOSEN} AS chosen`;

/** The histories' rows behind the row `h` of the item `k`; two of the three branches never run. */
const historyRows = (columns: string, more: string) =>
  HISTORIES.map(
    ({ table, match }) => `(SELECT ${columns} FROM ${table} r
       WHERE ${match} AND r.source = h.source AND r.condition = h.condition AND r.currency_code = $1 AND ${PRICE} IS NOT NULL ${more})`,
  ).join(' UNION ALL ');

/** The points of a pair of columns from `start` on; width_bucket counts those before it. */
function pointsFrom(column: 'month' | 'recent', start: string) {
  const slice = (part: string) =>
    `h.${column}_${part}[width_bucket(${start} - interval '1 microsecond', h.${column}_at) + 1:]`;
  return { days: `array_to_json(${slice('at')}::date[])`, prices: `array_to_json(${slice('price')})` };
}

/** By month: the stored last prices, with the last week by day for the change since the day before. */
export async function monthSeries(
  db: DbInterface,
  currency: string,
  keys: CurveKeys,
  days: number | null,
): Promise<MonthSeries[]> {
  const month = pointsFrom('month', days === null ? `'-infinity'::timestamptz` : START);
  const recent = pointsFrom('recent', 'NOW() - make_interval(days => 7)');
  const first =
    days === null
      ? '(SELECT h.first_at AS at, h.first_price AS price)'
      : `(${historyRows(`r.recorded_at AS at, (${PRICE})::float8 AS price`, `AND ${IN_WINDOW} ORDER BY ${UTC_DAY} LIMIT 1`)})`;
  return db.all<MonthSeries>(
    `SELECT ${ITEM}, to_char(f.at, 'YYYY-MM-DD') AS first_day, f.price AS first_price,
            ${month.days} AS days, ${month.prices} AS prices,
            json_build_object('days', ${recent.days}, 'prices', ${recent.prices}) AS recent
       FROM ${CURVES} CROSS JOIN LATERAL ${first} f`,
    paramsOf(currency, keys, days),
  );
}

/** By day over at most the 35 days that price_curves keeps daily. */
export function daySeries(db: DbInterface, currency: string, keys: CurveKeys, days: number) {
  const { days: at, prices } = pointsFrom('recent', START);
  return db.all<HistorySeries>(
    `SELECT s.*, s.days->>0 AS first_day, (s.prices->>0)::float8 AS first_price
       FROM (SELECT ${ITEM}, ${at} AS days, ${prices} AS prices FROM ${CURVES}) s
      WHERE s.days->>0 IS NOT NULL`,
    paramsOf(currency, keys, days),
  );
}

/** By day over any window, from the histories themselves: for one that holds a single month only, so few rows. */
export function wholeSeries(db: DbInterface, currency: string, keys: CurveKeys, days: number | null) {
  return db.all<HistorySeries>(
    `SELECT s.*, s.days->>0 AS first_day, (s.prices->>0)::float8 AS first_price
       FROM (SELECT ${ITEM}, p.* FROM ${CURVES}
              CROSS JOIN LATERAL (
                SELECT json_agg(x.at::date ORDER BY x.at) AS days, json_agg(x.price ORDER BY x.at) AS prices
                  FROM (${historyRows(`r.recorded_at AS at, (${PRICE})::float8 AS price`, days === null ? '' : `AND ${IN_WINDOW}`)}) x
                 WHERE x.at IS NOT NULL) p) s
      WHERE s.days IS NOT NULL`,
    paramsOf(currency, keys, days),
  );
}

const paramsOf = (currency: string, keys: CurveKeys, days: number | null) => [
  currency,
  keys.sets,
  keys.partNumbers,
  keys.partColors,
  keys.figNumbers,
  keys.figEstimated,
  ...(days === null ? [] : [days]),
];
