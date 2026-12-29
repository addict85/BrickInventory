/** Prices of parts and minifigures: BrickLink numbers and colours resolved, the price service
 * asked, the result kept with its history. Apart from set prices, which only read the cache. */
import type { CachedPriceRow } from '../repository/priceCache';
import { hasPrice } from '../../catalog';
import { logAndContinue } from '../../infra/error';
import { failDomain } from '../../infra/errorTexts';
import type { FinancesContext } from '../context';
import type { PriceLeader } from '../rows';
import { activePriceSource } from '../priceService';
import { type PriceData, type CachedQuestion, fetchPriceWithFallback, numberFrom } from './prices';
import {
  blColorResolver,
  loadBlNumbersBefore,
  resolveBlColorId,
  resolveBlPartNumber,
  type BlNumberOf,
} from './blLookup';

/** Otherwise every part would ask per condition individually. Keys as in fetchPartPrice:
 * BrickLink number|BrickLink color|condition. @param given the color and number translations of the caller's
 * valuation (blColorResolver, loadBlNumbersBefore); without them both are read here once. */
export async function preloadPartPrices(
  k: FinancesContext,
  parts: { partNumber: string; rbColorId: number }[],
  currency: string,
  given?: { colorOf: (rbColorId: number) => number | null; numberOf: BlNumberOf },
): Promise<Map<string, CachedPriceRow>> {
  const colorOf = given?.colorOf ?? (await blColorResolver(k));
  const numberOf =
    given?.numberOf ??
    (await loadBlNumbersBefore(
      k,
      parts.map(t => t.partNumber),
    ));
  const numbers: string[] = [],
    colors: number[] = [];
  for (const t of parts) {
    const color = colorOf(t.rbColorId);
    if (color === null) continue;
    numbers.push(numberOf(t.partNumber));
    colors.push(color);
  }
  const stock = new Map<string, CachedPriceRow>();
  if (!numbers.length) return stock;
  const rows = await k.priceCache.partsPricesLatest(numbers, colors, currency);
  for (const row of rows) stock.set(`${row.part_number}|${row.color_id}|${row.condition}`, row);
  return stock;
}

/** Like preloadPartPrices, for figures — only real prices. */
export async function preloadMinifigPrices(
  k: FinancesContext,
  minifigs: string[],
  currency: string,
): Promise<Map<string, CachedPriceRow>> {
  const stock = new Map<string, CachedPriceRow>();
  if (!minifigs.length) return stock;
  const rows = await k.priceCache.minifigsPricesLatest([...new Set(minifigs)], currency);
  for (const row of rows) stock.set(`${row.fig_number}|${row.condition}`, row);
  return stock;
}

type Writer = (avg: number, qavg: number) => Promise<unknown>;

/** A zero is remembered as well (holds back the fetch); a zero point in the history would look like a price crash. */
async function rememberWithHistory(
  g: PriceLeader | null | undefined,
  location: string,
  cache: Writer,
  history: Writer,
) {
  const row = { avg_price: numberFrom(g?.avg_price), qty_avg_price: numberFrom(g?.qty_avg_price) };
  await cache(row.avg_price, row.qty_avg_price);
  if (hasPrice(row)) await history(row.avg_price, row.qty_avg_price).catch(logAndContinue(location));
  return row;
}

/** Number and color translated for cache, fetch and writing, otherwise they would not match each other.
 * @param stock from preloadPartPrices; if a key is missing, there is no fresh entry. */
export async function fetchPartPrice(
  k: FinancesContext,
  partNumber: string,
  rbColorId: number,
  condition: string,
  currency: string,
  ttl: number,
  stock: Map<string, CachedPriceRow> | null = null,
  account: number | null = null,
): Promise<PriceData> {
  const color = await resolveBlColorId(k, rbColorId);
  if (color === null) failDomain('not_found', 'no_bricklink_price');
  const number = await resolveBlPartNumber(k, partNumber, account);
  const f = Number(color) || 0;
  const source = await activePriceSource(k);
  const cache = k.priceCache;
  const question: CachedQuestion = {
    name: `Part price ${partNumber}${number !== partNumber ? ` (bl ${number})` : ''} color ${color} (rb color ${rbColorId})`,
    source,
    read: c => (stock ? (stock.get(`${number}|${f}|${c}`) ?? null) : cache.partPriceFresh(number, f, c, currency, ttl)),
    ask: c => source.partPrice(k, number, f, { condition: c, currency }),
    remember: (c, g) =>
      rememberWithHistory(
        g,
        'prices:write part history',
        (avg, qavg) => cache.rememberPartPrice(number, f, c, currency, avg, qavg, source.id),
        (avg, qavg) => cache.rememberPartHistory(number, f, c, currency, avg, qavg, source.id),
      ),
  };
  return fetchPriceWithFallback(k, question, condition, ttl);
}

/** Like fetchPartPrice; only real prices are read, no estimates.
 * @param stock from preloadMinifigPrices; if a key is missing, there is no fresh entry. */
export async function fetchMinifigPrice(
  k: FinancesContext,
  figNumber: string,
  condition: string,
  currency: string,
  ttl: number,
  stock: Map<string, CachedPriceRow> | null = null,
): Promise<PriceData> {
  const cache = k.priceCache;
  const source = await activePriceSource(k);
  const question: CachedQuestion = {
    name: `Minifig price ${figNumber}`,
    source,
    read: c =>
      stock ? (stock.get(`${figNumber}|${c}`) ?? null) : cache.minifigPriceFresh(figNumber, c, currency, ttl),
    ask: c => source.figurePrice(k, figNumber, { condition: c, currency }),
    remember: (c, g) =>
      rememberWithHistory(
        g,
        'prices:write minifig history',
        (avg, qavg) => cache.rememberMinifigPrice(figNumber, c, currency, avg, qavg, source.id),
        (avg, qavg) => cache.rememberMinifigHistory(figNumber, c, currency, avg, qavg, source.id),
      ),
  };
  return fetchPriceWithFallback(k, question, condition, ttl);
}
