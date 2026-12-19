/** The BrickLink facade: number and color mapping, links, catalog entries and the price guide with their
 * caches. The link resolver stays at the root, the catalog detail names the link of a set too. */
import type { Db } from '../../../db/database';
import { bound, buildArea, type Inspect } from '../../infra/area';
import * as bricklinkLink from '../bricklinkLink';
import { access, type CatalogContext, type CatalogDependencies } from '../context';
import * as blMappingService from './blMapping';
import * as bricklinkPrices from './bricklinkPrices';

export function createBricklink(a: CatalogDependencies, inspect?: Inspect<CatalogContext>) {
  return buildArea(
    a,
    (db: Db) => access(db, a.readContract),
    (k: CatalogContext) => ({
      rememberBlNumber: bound(k)(blMappingService.rememberBlNumber),
      rememberBlNumbers: bound(k)(blMappingService.rememberBlNumbers),
      rememberOwnBlNumber: bound(k)(blMappingService.rememberOwnBlNumber),
      blNumberOf: bound(k)(blMappingService.blNumberOf),
      blFetchNumber: bound(k)(blMappingService.blFetchNumber),
      blFetchNumbers: bound(k)(blMappingService.blFetchNumbers),
      rememberBlColorNumbers: bound(k)(blMappingService.rememberBlColorNumbers),
      blColorChart: bound(k)(blMappingService.blColorChart),
      resolveBlLinks: bound(k)(bricklinkLink.resolveMany),
      resolveBlLink: bound(k)(bricklinkLink.resolveSingle),
      setKnownInCatalog: bound(k)(bricklinkPrices.setKnownInCatalog),
      catalogEntry: bound(k)(bricklinkPrices.catalogEntry),
      emptySubsetsCache: bound(k)(bricklinkPrices.clearSubsetsCache),
      emptyCatalogCache: bound(k)(bricklinkPrices.clearCatalogCache),
      cacheState: bound(k)(bricklinkPrices.getCacheStats),
      priceGuide: bound(k)(bricklinkPrices.priceGuideQuery),
    }),
    inspect,
  );
}

export type BricklinkServices = ReturnType<typeof createBricklink>;
