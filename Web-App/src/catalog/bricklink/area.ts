/** The BrickLink facade: number and color mapping, links, catalog entries and the price guide with their
 * caches. The link resolver stays at the root, the catalog detail names the link of a set too. */
import type { Database } from '../../../db/database';
import { bindAll, bound, buildArea, type Inspect } from '../../infra/area';
import * as bricklinkLink from '../bricklinkLink';
import { access, type CatalogContext, type CatalogDependencies } from '../context';
import * as boMappingRepository from '../repository/boMapping';
import * as blMappingService from './blMapping';
import * as boMappingService from './boMapping';
import * as bricklinkPrices from './bricklinkPrices';

export function createBricklink(a: CatalogDependencies, inspect?: Inspect<CatalogContext>) {
  return buildArea(
    a,
    (db: Database) => access(db, a.readContract),
    (k: CatalogContext) => ({
      ...bindAll(k, blMappingService),
      ...bindAll(k, boMappingService, ['rememberBoIds', 'rememberBoIdsByBlNumber', 'rememberBoColors', 'priceBoid']),
      wantBoid: bound(k.db)(boMappingRepository.wantBoid),
      withoutBoid: bound(k.db)(boMappingRepository.withoutBoid),
      boidsListed: bound(k.db)(boMappingRepository.boidsListed),
      boidChecked: bound(k.db)(boMappingRepository.boidChecked),
      resolveBlLinks: bound(k)(bricklinkLink.resolveMany),
      resolveBlLink: bound(k)(bricklinkLink.resolveSingle),
      ...bindAll(k, bricklinkPrices, ['setKnownInCatalog', 'catalogEntry']),
      emptySubsetsCache: bound(k)(bricklinkPrices.clearSubsetsCache),
      emptyCatalogCache: bound(k)(bricklinkPrices.clearCatalogCache),
      cacheState: bound(k)(bricklinkPrices.getCacheStats),
      priceGuide: bound(k)(bricklinkPrices.priceGuideQuery),
    }),
    inspect,
  );
}

export type BricklinkServices = ReturnType<typeof createBricklink>;
