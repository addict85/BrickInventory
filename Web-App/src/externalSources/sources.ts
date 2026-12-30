/** The one path to clients/. Whatever needs a key, quota or throttle is created in
 * buildSources() per access; the rest is here as an export. */
import type { ClientsAccess } from '../../clients/access';
import { createBricklink } from '../../clients/bricklink';
import { createBrickowl } from '../../clients/brickowl';
import { createBrickset } from '../../clients/brickset';
import { downloadFile, createRebrickable } from '../../clients/rebrickable';
import { revocationListFetch } from '../../clients/googleAttestation';
import { loadCatalogCsv } from '../../clients/rebrickableCsv';
import { openImage, fetchImage, IMAGE_HEADERS, type ImageFetch } from '../../clients/imageCdn';
import { ecbFetch } from '../../clients/ecb';
import { legoFetch, type LegoFetch } from '../../clients/legoBalance';
import { hostAllowed } from '../infra/externalAddresses';

export { asFetchError } from '../../clients/fetchError';
export { BricklinkNotReachable } from '../../clients/bricklink';
export { ECB_HISTORY, ECB_DAILY_RATES, firstZipFile, readHistory, readDailyRates } from '../../clients/ecb';
export { firstBlNumber } from '../../clients/rebrickable';
export { RebrickableLocked, RebrickableThrottled } from '../../clients/rebrickableErrors';
export { RbSet, RbSetMinifig, rbPage } from '../../clients/responses';
export { IMAGE_HEADERS, IMAGE_HEADERS_WITHOUT_REFERER } from '../../clients/imageCdn';
export { ALLOWED_BALANCE_HOSTS, type LegoFetch } from '../../clients/legoBalance';
export { BO_PRICE_FILES, type BoPriceFile } from '../../clients/brickowl';
export type { Fetch, Rate } from '../../clients/ecb';
export type { RbSetPart } from '../../clients/rebrickable';
export type { ClientsAccess } from '../../clients/access';

/** The hosts LEGO runs for gift cards and instruction PDFs (the BDP bucket is LEGO's too). */
const LEGO_HOSTS = ['lego.com', 'www.lego.com', 'assets.lego.com', 'bdpinstructions.s3.amazonaws.com'];

class LegoComOff extends Error {}

const legoComOff = async (): Promise<never> => {
  throw new LegoComOff('requests to lego.com are switched off (LEGO_COM_REQUESTS=0)');
};

/** The clients of an access as one flat object, so callers name a function, not a provider;
 * `setDetails` is the one from Brickset, `brickset` the whole group for the instructions (getInstructions). */
export function buildSources(
  clients: ClientsAccess,
  legoCom: () => boolean = () => true,
  imageAgent: () => string | null = () => null,
) {
  // The transport stays in the client: domain code asks typed questions, the retry lives in one place.
  const { httpsGetRobust, ...rb } = createRebrickable(clients);
  const bs = createBrickset(clients);
  const bl = createBricklink(clients);
  // Asked per call: the operator's switch (LEGO_COM_REQUESTS) covers every way to LEGO's hosts.
  const gatedLegoFetch: LegoFetch = (url, init) => (legoCom() ? legoFetch(url, init) : legoComOff());
  const gatedDownload = (url: string, target: string, maxBytes?: number, start?: Buffer) =>
    legoCom() || !hostAllowed(url, LEGO_HOSTS)
      ? downloadFile(url, target, maxBytes, start, imageAgent() ?? undefined)
      : Promise.resolve(false);
  /** The operator's IMG_USER_AGENT for every image, whoever asks: proxy, image job or catalogue sync. */
  const asOperatorSays = (o: ImageFetch): ImageFetch => {
    const own = imageAgent();
    return own ? { ...o, headers: { ...(o.headers ?? IMAGE_HEADERS), 'User-Agent': own } } : o;
  };
  return {
    ...rb,
    ...bl,
    ...createBrickowl(clients),
    fromRetryQueue: bs.fromRetryQueue,
    getSetByBarcode: bs.getSetByBarcode,
    getSetByEan: bs.getSetByEan,
    setDetails: bs.setDetails,
    checkBricksetAccess: bs.checkBricksetAccess,
    brickset: bs,
    loadCatalogCsv,
    /** Without a key; here so that a test replaces it per set of services (testSources). */
    legoFetch: gatedLegoFetch,
    revocationListFetch,
    /** Switched off, a LEGO-hosted file is not fetched; the instruction keeps its link only. */
    downloadFile: gatedDownload,
    /** A page image of a scanned instruction (brickinstructions.com). */
    instructionImage: async (url: string, headers: Record<string, string>, timeoutMs: number) => {
      const { status, buffer } = await httpsGetRobust(url, headers, timeoutMs);
      return { status, buffer };
    },
    openImage: (url: string, o: ImageFetch) => openImage(url, asOperatorSays(o)),
    fetchImage: (url: string, o: ImageFetch) => fetchImage(url, asOperatorSays(o)),
    ecbFetch,
  };
}

export type Sources = ReturnType<typeof buildSources>;
