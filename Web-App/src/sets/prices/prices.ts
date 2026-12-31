/** Market price, price history and price alert of a set. */
import type { Viewer } from '../../household';
import { normalizeSetNumber } from '../../contract/setNumber';
import type { ConditionState } from '../../contract/input';
import type { CsvImportReport } from '../../contract/csvFormat';
import * as repo from '../repository/setDetail';
import { setEntryMetrics } from '../repository/sets';
import { marketMinusPurchase } from '../../contract/money';
import { attempt } from '../../infra/result';
import type { SetsContext } from '../context';
import { DEFAULT_CURRENCY } from '../../contract/currencies';

/** In the inventory's condition. null: no set in scope. */
export async function setPrice(k: SetsContext, uid: number, scopeChoice: Viewer | number[], sn: string) {
  const scope = await k.household.scopeFrom(scopeChoice);
  const set = await repo.setInScope(k.db, sn, scope);
  if (!set) return null;
  // The currency from the setting: the app sent its local start value before it knew
  // the setting.
  const currency = await currencyOf(k, uid);
  const guideType = String(await k.settings.userValue(uid, 'price_guide_type', 'sold'));
  const ttlHours = await k.settings.globalSetting('price_cache_ttl');
  const price = await attempt('sets:price', async () =>
    k.finances.fetchPrice(sn, await k.finances.setState(scope, sn), guideType, currency, ttlHours, null),
  );
  if (!price.ok)
    return {
      set_number: sn,
      currency,
      min_price: null,
      avg_price: null,
      max_price: null,
      qty_avg_price: null,
      pnl_amount: null,
      no_price: true,
      error: price.error.reason,
    };
  const pd = price.value;
  const noPrice = !!(pd as { no_price?: boolean }).no_price;
  const market = noPrice ? null : (pd.avg_price ?? pd.qty_avg_price);
  const purchase = (await setEntryMetrics(k.db, scope, sn))?.avg_purchase_price;
  return {
    set_number: sn,
    currency,
    min_price: pd.min_price,
    avg_price: pd.avg_price,
    max_price: pd.max_price,
    qty_avg_price: pd.qty_avg_price,
    from_cache: pd.from_cache,
    // Against the same avg_purchase_price the set response carries.
    pnl_amount: marketMinusPurchase(market, purchase),
    no_price: noPrice,
  };
}

/** The currency from the settings, not from the request: two sources
 * would drift apart at the next change. */
async function currencyOf(k: SetsContext, uid: number): Promise<string> {
  return String(await k.settings.userValue(uid, 'currency', DEFAULT_CURRENCY));
}

export function readSetAlerts(k: SetsContext, uid: number, sn: string) {
  return k.priceAlerts.alertsFor(uid, normalizeSetNumber(sn));
}

export async function setPriceAlert(
  k: SetsContext,
  uid: number,
  sn: string,
  input: Parameters<SetsContext['priceAlerts']['setAlert']>[3],
) {
  return k.priceAlerts.setAlert(uid, normalizeSetNumber(sn), await currencyOf(k, uid), input);
}

export function deletePriceAlert(k: SetsContext, uid: number, sn: string, condition: ConditionState | undefined) {
  return k.priceAlerts.deleteAlert(uid, normalizeSetNumber(sn), condition ?? 'N');
}

export async function startAlertCsvImport(k: SetsContext, uid: number, text: string) {
  return k.jobTracking.waitForJob<CsvImportReport, 'csv_import'>(
    'csv_import',
    { user_id: uid, source: 'alerts_csv', input: { currency: await currencyOf(k, uid), text } },
    { userId: uid },
  );
}

export async function setPriceHistory(
  k: SetsContext,
  uid: number,
  viewer: Viewer | number[],
  sn: string,
  conditions?: 'all',
) {
  return k.finances.priceHistorySet(viewer, sn, await currencyOf(k, uid), conditions === 'all');
}
