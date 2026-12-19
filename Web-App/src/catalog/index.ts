/** The public face of the area: others import only from here, the cut below stays free. */
export { isGuess } from './barcodeSource';
export { hasPrice, marketPriceFrom, withoutBricklinkPrice, type CatalogEntry } from './bricklink';
export { NO_COLOR } from './colors';
export { forSet } from './priceComparison';
export { setNumberCandidates } from './productTitle';
export { createCatalog } from './area';
export { CATALOGS_WITH_IMAGE } from './catalogImages';
export * as csvSwap from './csvSwap';
export type { CatalogServices, BricklinkServices, CatalogPiecesServices } from './area';
export { ImagesPayload } from './jobs';
export type { SetPartRow } from './pieces';
