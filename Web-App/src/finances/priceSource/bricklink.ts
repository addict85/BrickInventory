/** BrickLink answers per item and counts every question against the daily quota. */
import { hasPrice, withoutBricklinkPrice } from '../../catalog';
import { BricklinkNotReachable } from '../../externalSources';
import { attempt } from '../../infra/result';
import type { FinancesContext } from '../context';
import type { PriceLeader } from '../rows';
import type { PriceQuestion, PriceSource } from './source';

/** Sales first, otherwise offers: for parts in rare colors "no sale
 * in six months" is the normal case. */
async function piecePrice(
  k: FinancesContext,
  path: string,
  q: PriceQuestion,
  extra: Record<string, string> = {},
): Promise<PriceLeader | null> {
  const ask = (guide_type: string) =>
    k.externalSources.sources.bricklinkRequest('GET', path, {
      guide_type,
      new_or_used: q.condition,
      currency_code: q.currency,
      vat: 'N',
      ...extra,
    });
  const sold = await ask('sold');
  if (hasPrice(sold)) return sold;
  const offers = await attempt('prices:old', ask('stock'));
  return offers.ok && hasPrice(offers.value) ? offers.value : sold;
}

export const bricklinkPrices: PriceSource = {
  id: 'bricklink',
  name: 'BrickLink',
  credential: 'bricklink_consumer_key',
  notReachable: 'BrickLink not reachable (maintenance)',
  knowsOwnFigures: false,
  ready: async () => true,
  quotaFree: async k => (await k.externalSources.quotaFree('bricklink')).allowed,
  knownWithoutPrice: withoutBricklinkPrice,
  waits: e => (e instanceof BricklinkNotReachable ? 'service' : null),
  setPrice: (k, setNumber, guideType, q) => k.bricklink.priceGuide(setNumber, q.condition, guideType, q.currency),
  partPrice: (k, number, blColor, q) =>
    piecePrice(k, `/items/part/${number}/price`, q, blColor ? { color_id: String(blColor) } : {}),
  figurePrice: (k, figNumber, q) => piecePrice(k, `/items/minifig/${figNumber}/price`, q),
};
