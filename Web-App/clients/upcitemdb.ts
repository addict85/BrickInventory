/**
 * UPCitemdb: product title for an EAN (free, 100 queries per day). The
 * title is retailer text; which number in it is the set number is decided by
 * src/catalog/productTitle.ts.
 */
import { fetchHttps } from '../src/infra/fetch';
import { apiUserAgent } from '../src/infra/appVersion';
import { ALLOWED_API_HOSTS } from '../src/infra/externalAddresses';
import { reportAndDeliver } from '../src/infra/error';

/** One attempt: the last source of a scan someone waits for. A 429 here is the daily limit, which no
 * retry seconds later lifts. */
export async function productTitle(ean13: string): Promise<string | null> {
  try {
    const reply = await fetchHttps(`https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(ean13)}`, {
      hosts: ALLOWED_API_HOSTS,
      maxBytes: 1024 * 1024,
      timeoutMs: 6000,
      headers: { 'User-Agent': apiUserAgent() },
    });
    if (reply.status !== 200) return null;
    return JSON.parse(reply.body.toString('utf8'))?.items?.[0]?.title || null;
  } catch (e) {
    // Exception: the last of several barcode sources; without an answer the EAN counts as unknown.
    return reportAndDeliver('upcitemdb:fetch', null)(e);
  }
}
