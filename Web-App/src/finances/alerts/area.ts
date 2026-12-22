/** The price alerts facade: an account's alerts per set, their CSV form and renumbering. The service
 * file stays at the root, because the price run checks the alerts after every price it fetches. */
import type { Database } from '../../../db/database';
import { bindAll, buildArea, type Inspect } from '../../infra/area';
import * as priceAlert from '../priceAlert';
import * as renumber from '../repository/renumber';
import { access, type FinancesContext, type FinancesDependencies } from '../context';

export function createPriceAlerts(a: FinancesDependencies, inspect?: Inspect<FinancesContext>) {
  return buildArea(
    a,
    (db: Database) => access(db, a.readModel),
    (k: FinancesContext) => ({
      ...bindAll(k, priceAlert, [
        'alarmTransfer',
        'alertsFromCsv',
        'alertsFor',
        'allAlerts',
        'triggeredSince',
        'priceAlertsCsvChunks',
        'deleteAlert',
        'restoreAlert',
        'setAlert',
      ]),
      ...bindAll(k.db, renumber, ['renumberAlerts']),
    }),
    inspect,
  );
}

export type PriceAlertsServices = ReturnType<typeof createPriceAlerts>;
