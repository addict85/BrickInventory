/** The price alerts facade: an account's alerts per set, their CSV form and renumbering. The service
 * file stays at the root, because the price run checks the alerts after every price it fetches. */
import type { Db } from '../../../db/database';
import { bound, buildArea, type Inspect } from '../../infra/area';
import * as priceAlert from '../priceAlert';
import * as renumber from '../repository/renumber';
import { access, type FinancesContext, type FinancesDependencies } from '../context';

export function createPriceAlerts(a: FinancesDependencies, inspect?: Inspect<FinancesContext>) {
  return buildArea(
    a,
    (db: Db) => access(db, a.readModel),
    (k: FinancesContext) => ({
      alarmTransfer: bound(k)(priceAlert.alarmTransfer),
      alertsFromCsv: bound(k)(priceAlert.alertsFromCsv),
      alertsFor: bound(k)(priceAlert.alertsFor),
      allAlerts: bound(k)(priceAlert.allAlerts),
      triggeredSince: bound(k)(priceAlert.triggeredSince),
      priceAlertsCsvChunks: bound(k)(priceAlert.priceAlertsCsvChunks),
      deleteAlert: bound(k)(priceAlert.deleteAlert),
      setAlert: bound(k)(priceAlert.setAlert),
      renumberAlerts: bound(k.db, renumber.renumberAlerts),
    }),
    inspect,
  );
}

export type PriceAlertsServices = ReturnType<typeof createPriceAlerts>;
