/** The one place that knows which price services exist and which one the administrator chose (`price_service`).
 * Whoever holds a source keeps it for the whole question: a price is stored under the service it was asked from,
 * never under the one that happens to be chosen when the answer arrives. */
import type { FinancesContext } from './context';
import { bricklinkPrices } from './priceSource/bricklink';
import { brickowlPrices } from './priceSource/brickowl';
import type { PriceSource } from './priceSource/source';
import type { PriceService } from './rows';

const SOURCES: Record<PriceService, PriceSource> = { bricklink: bricklinkPrices, brickowl: brickowlPrices };

export const activePriceService = (k: FinancesContext): Promise<PriceService> =>
  k.settings.globalSetting('price_service');

/** The service not in use, whose name a history needs that still holds its prices. */
export const otherPriceService = (service: PriceService): PriceService =>
  service === 'brickowl' ? 'bricklink' : 'brickowl';

export const activePriceSource = async (k: FinancesContext): Promise<PriceSource> =>
  SOURCES[await activePriceService(k)];

/** Whether the chosen service has what it needs to be asked at all.
 * @param chosen the setting, where the caller has read it together with others */
export async function priceSourceAccess(
  k: FinancesContext,
  chosen?: PriceService,
): Promise<{ source: PriceSource; access: boolean }> {
  const source = SOURCES[chosen ?? (await activePriceService(k))];
  return { source, access: !!(await k.settings.globalValue(source.credential)) };
}

/** The same for other areas, which only need the name. */
export async function priceServiceAccess(k: FinancesContext): Promise<{ service: PriceService; access: boolean }> {
  const { source, access } = await priceSourceAccess(k);
  return { service: source.id, access };
}

/** What the chosen service answers now, past every cache (diagnostics). */
export const askActiveSetPrice = async (k: FinancesContext, setNumber: string, condition: string, currency: string) =>
  (await activePriceSource(k)).setPrice(k, setNumber, 'sold', { condition, currency });
