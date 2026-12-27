/** The connection comes from the log: it starts before the database layer
 * and must not import it. */
export interface Querier {
  query(sql: string, values?: unknown[]): Promise<unknown>;
}

export function writeLogRows(pool: Querier, rows: { level: string; message: string }[]) {
  const vals = rows.map((_, i) => `($${i * 2 + 1},$${i * 2 + 2})`).join(',');
  return pool.query(
    `INSERT INTO app_logs (level,message) VALUES ${vals}`,
    rows.flatMap(r => [r.level, r.message]),
  );
}

interface Reader {
  get<T>(sql: string): Promise<T | undefined>;
}

/** The roles of the app only append; the age (48 hours) is fixed in the owner's function (migration 0293). */
export async function deleteOldLogRows(db: Reader): Promise<number> {
  return (await db.get<{ n: number }>('SELECT app_logs_cleanup() AS n'))?.n ?? 0;
}
