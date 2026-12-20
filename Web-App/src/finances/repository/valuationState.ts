import type { DbInterface } from '../../../db/database';
import { LOCKS } from '../../infra/lockNamespaces';

/** Whose stored valuation: the viewer (their currency) and the scope (accounts and currency). */
export interface ValuationKey {
  owner: number;
  scope: string;
}

/** One stored set: the tile numbers as columns, the rest of its valuation as JSON. */
export interface StoredValuation {
  set_number: string;
  tile_price: number | null;
  tile_pnl_pct: number | null;
  tile_source: string | null;
  tile_value_total: number | null;
  valued: unknown;
}

/** The counters a valuation of `uids` depends on now, and the ones the stored valuation was built from. */
export async function valuationState(
  db: DbInterface,
  key: ValuationKey,
  uids: number[],
): Promise<{ current: string; built: string | null }> {
  const r = await db.get<{ current: string | null; built: string | null }>(
    `SELECT (SELECT v FROM valuation_price_state WHERE id = 1)::text || ':' ||
            (SELECT string_agg(COALESCE(vu.v, 0)::text, ',' ORDER BY u.id)
               FROM unnest($3::int[]) AS u(id) LEFT JOIN valuation_version_user vu ON vu.user_id = u.id) AS current,
            (SELECT built_from FROM set_valuation_state WHERE user_id = $1 AND scope = $2) AS built`,
    [key.owner, key.scope, uids],
  );
  return { current: r?.current ?? '', built: r?.built ?? null };
}

/** Without waiting: a second request building the same valuation answers from its own calculation. */
export async function lockValuation(tx: DbInterface, owner: number): Promise<boolean> {
  return !!(
    await tx.get<{ ok: boolean }>('SELECT pg_try_advisory_xact_lock($1, $2) AS ok', [LOCKS.SET_VALUATION, owner])
  )?.ok;
}

/** Replaces the stored valuation of `key` in the caller's transaction; scopes of the viewer unused for a
 * month (another currency, another household view) go with it. */
export async function storeValuation(
  tx: DbInterface,
  key: ValuationKey,
  builtFrom: string,
  rows: StoredValuation[],
): Promise<void> {
  await tx.run(
    `INSERT INTO set_valuation_state (user_id, scope, built_from, built_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id, scope) DO UPDATE SET built_from = $3, built_at = now()`,
    [key.owner, key.scope, builtFrom],
  );
  await tx.run('DELETE FROM set_valuation WHERE user_id = $1 AND scope = $2', [key.owner, key.scope]);
  await tx.run(
    `INSERT INTO set_valuation (user_id, scope, set_number, tile_price, tile_pnl_pct, tile_source, tile_value_total, valued)
     SELECT $1, $2, x.set_number, x.tile_price, x.tile_pnl_pct, x.tile_source, x.tile_value_total, x.valued
       FROM jsonb_to_recordset($3::jsonb) AS x(set_number text, tile_price numeric, tile_pnl_pct numeric,
                                               tile_source text, tile_value_total numeric, valued jsonb)`,
    [key.owner, key.scope, JSON.stringify(rows)],
  );
  await tx.run(
    `DELETE FROM set_valuation_state WHERE user_id = $1 AND scope <> $2 AND built_at < now() - interval '30 days'`,
    [key.owner, key.scope],
  );
}

export function storedValuations(db: DbInterface, key: ValuationKey) {
  return db.all<{ set_number: string; valued: unknown }>(
    'SELECT set_number, valued FROM set_valuation WHERE user_id = $1 AND scope = $2',
    [key.owner, key.scope],
  );
}
