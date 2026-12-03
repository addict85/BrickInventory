/** The wanted list's side of the finances' read model (src/finances/readModel.ts): the price run
 * also fetches prices for wanted sets, in the wanted condition. */
import type { DbInterface } from '../../../db/database';
import type { PriceSpace, StateRow, WantedReadModel } from '../../finances/readModel';

/** Bound to one connection or transaction. */
export const financeReadModel = (db: DbInterface): WantedReadModel => ({
  wantedListsPlaces: () => db.all<PriceSpace>('SELECT DISTINCT user_id, set_number FROM wanted'),
  desiredStates: (userId, setNumbers) =>
    db.all<StateRow>(
      `SELECT DISTINCT set_number, COALESCE(condition,'N') AS c
         FROM wanted WHERE user_id = $1 AND set_number = ANY($2)`,
      [userId, setNumbers],
    ),
});
