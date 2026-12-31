/** The wanted list's side of the finances' read model (src/finances/readModel.ts): the price run
 * also fetches prices for wanted sets, new and used, since the wishlist's chart compares the two. */
import type { DbInterface } from '../../../db/database';
import type { PricedSet, StateRow, WantedReadModel } from '../../finances/readModel';

/** Bound to one connection or transaction. */
export const financeReadModel = (db: DbInterface): WantedReadModel => ({
  wantedSets: () => db.all<PricedSet>('SELECT DISTINCT user_id, set_number FROM wanted'),
  desiredStates: (userId, setNumbers) =>
    db.all<StateRow>(
      `SELECT DISTINCT set_number, c
         FROM wanted CROSS JOIN (VALUES ('N'), ('U')) AS both_conditions(c)
        WHERE user_id = $1 AND set_number = ANY($2)`,
      [userId, setNumbers],
    ),
});
