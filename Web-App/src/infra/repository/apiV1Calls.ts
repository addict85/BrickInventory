import type { Querier } from './appLogs';

export type V1CallRow = { route: string; client: string; calls: number; last_day: string };

/** Adds to the day's row, so several web processes can each write their own counts. */
export function addV1Calls(pool: Querier, rows: { route: string; client: string; count: number }[]) {
  const vals = rows.map((_, i) => `(CURRENT_DATE,$${i * 3 + 1},$${i * 3 + 2},$${i * 3 + 3})`).join(',');
  return pool.query(
    `INSERT INTO api_v1_calls (day, route, client, count) VALUES ${vals}
     ON CONFLICT (day, route, client) DO UPDATE SET count = api_v1_calls.count + EXCLUDED.count`,
    rows.flatMap(r => [r.route, r.client, r.count]),
  );
}

export function deleteOldV1Calls(pool: Querier) {
  return pool.query(`DELETE FROM api_v1_calls WHERE day < CURRENT_DATE - 90`);
}

/** Only the read the admin page needs; the access comes from its caller. */
export interface Reader {
  all<T>(sql: string, params?: unknown[]): Promise<T[]>;
}

export function v1CallsSince(db: Reader, days: number) {
  return db.all<V1CallRow>(
    `SELECT route, client, SUM(count)::int AS calls, to_char(MAX(day), 'YYYY-MM-DD') AS last_day
       FROM api_v1_calls
      WHERE day > CURRENT_DATE - $1::int
      GROUP BY route, client
      ORDER BY calls DESC, route, client
      LIMIT 200`,
    [days],
  );
}
