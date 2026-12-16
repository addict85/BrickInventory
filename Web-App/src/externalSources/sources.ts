/** The one path to clients/. Whatever needs a key, quota or throttle is created in
 * buildSources() per access; the rest is here as an export. */
import type { ClientsAccess } from '../../clients/access';
import { createBricklink } from '../../clients/bricklink';
import { createBrickset } from '../../clients/brickset';
import { downloadFile, createRebrickable } from '../../clients/rebrickable';
import { productTitle } from '../../clients/upcitemdb';
import { revocationListFetch } from '../../clients/googleAttestation';
import { loadCatalogCsv } from '../../clients/rebrickableCsv';
import { openImage, fetchImage } from '../../clients/imageCdn';
import { ecbFetch } from '../../clients/ecb';
import { legoFetch } from '../../clients/legoBalance';

export { asFetchError } from '../../clients/fetchError';
export { BricklinkNotReachable } from '../../clients/bricklink';
export { ECB_HISTORY, ECB_DAILY_RATES, firstZipFile, readHistory, readDailyRates } from '../../clients/ecb';
export { firstBlNumber } from '../../clients/rebrickable';
export { RebrickableLocked, RebrickableThrottled } from '../../clients/rebrickableErrors';
export { RbSet, RbSetMinifig, rbPage } from '../../clients/responses';
export { IMAGE_HEADERS, IMAGE_HEADERS_WITHOUT_REFERER } from '../../clients/imageCdn';
export { legoFetch };
export { ALLOWED_BALANCE_HOSTS, type LegoFetch } from '../../clients/legoBalance';
export type { Fetch, Rate } from '../../clients/ecb';
export type { RbSetPart } from '../../clients/rebrickable';
export type { ClientsAccess } from '../../clients/access';

/** The clients of an access as one flat object, so callers name a function, not a provider;
 * `setDetails` is the one from Brickset, `brickset` the whole group for the instructions (getInstructions). */
export function buildSources(clients: ClientsAccess) {
  // The transport stays in the client: domain code asks typed questions, the retry lives in one place.
  const { httpsGetRobust, ...rb } = createRebrickable(clients);
  const bs = createBrickset(clients);
  const bl = createBricklink(clients);
  return {
    ...rb,
    ...bl,
    fromRetryQueue: bs.fromRetryQueue,
    getSetByBarcode: bs.getSetByBarcode,
    getSetByEan: bs.getSetByEan,
    setDetails: bs.setDetails,
    checkBricksetAccess: bs.checkBricksetAccess,
    brickset: bs,
    productTitle,
    loadCatalogCsv,
    /** Without a key; here so that a test replaces it per set of services (testSources). */
    legoFetch,
    revocationListFetch,
    downloadFile,
    /** A page image of a scanned instruction (brickinstructions.com). */
    instructionImage: async (url: string, headers: Record<string, string>, timeoutMs: number) => {
      const { status, buffer } = await httpsGetRobust(url, headers, timeoutMs);
      return { status, buffer };
    },
    openImage,
    fetchImage,
    ecbFetch,
  };
}

export type Sources = ReturnType<typeof buildSources>;
