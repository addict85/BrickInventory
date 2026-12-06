/** The BrickLink "no catalog entry" marker, read once: the catalog stores it under the number WITH
 * suffix (bricklinkPrices.ts), and price run, valuation and diagnostics must ask it the same way. */
interface CatalogEntry {
  is_gear?: boolean | null;
  bl_type?: string | null;
  fetched_at?: string | Date | null;
}

/** Then the fetch is not needed: it costs quota and ends in an error anyway. */
export function withoutBricklinkPrice(entry: CatalogEntry | null | undefined, now = Date.now()): boolean {
  if (!(entry?.is_gear === true && entry?.bl_type === 'NONE')) return false;
  // Only for a while: a new set often appears in the BrickLink catalog only days
  // after its release.
  const since = entry.fetched_at ? new Date(entry.fetched_at).getTime() : NaN;
  return Number.isFinite(since) && now - since < UNKNOWN_APPLIES_DAYS * 86_400_000;
}

export const UNKNOWN_APPLIES_DAYS = 7;
