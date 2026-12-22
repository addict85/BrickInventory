/** The area's factory: services as a closure over k (buildArea, src/infra/area.ts). Whoever holds a lock connection of their own calls the repository directly with it. */
import type { Database } from '../../db/database';
import { bindAll, bound, buildArea, type Inspect } from '../infra/area';
import { Compartments } from '../infra/cache';
import * as service from './service';
import * as colors from './colors';
import * as rbInventory from './rbInventory';
import * as rebrickableCatalog from './rebrickableCatalog';
import * as setMaster from './setMaster';
import * as catalogImages from './catalogImages';
import { createBricklink } from './bricklink';
import { createCatalogPieces } from './pieces';
import { access, type CatalogDependencies, type CatalogContext } from './context';

export type { CatalogDependencies } from './context';

/** One callback per facade name, so a test can look into each facade's context. */
type InspectFacade = (facade: string) => Inspect<CatalogContext> | undefined;

/** Catalog sets and their master data; the BrickLink side and the part and figure rows are facades of
 * their own. All three share one context shape and the compartments (the BrickLink caches). */
export function createCatalog(a: Omit<CatalogDependencies, 'compartments'>, inspect?: InspectFacade) {
  const deps: CatalogDependencies = { ...a, compartments: new Compartments() };
  return {
    catalog: buildArea(deps, (db: Database) => access(db, deps.readContract), catalogServices, inspect?.('catalog')),
    bricklink: createBricklink(deps, inspect?.('bricklink')),
    catalogPieces: createCatalogPieces(deps, inspect?.('catalogPieces')),
  };
}

function catalogServices(k: CatalogContext) {
  return {
    ...bindAll(k, service),
    ...bindAll(k, colors, ['colorList']),
    ...bindAll(k, rbInventory),
    setInfo: bound(k)(rebrickableCatalog.setDetails),
    allSetParts: bound(k)(rebrickableCatalog.allSetParts),
    minifigParts: bound(k)(rebrickableCatalog.minifigPartsQuery),
    catalogStatus: bound(k.db, setMaster.catalogStatus),
    rememberCatalogPlaceholder: bound(k.db, setMaster.rememberCatalogPlaceholder),
    rememberSetCatalog: bound(k.db, setMaster.rememberSetCatalog),
    rebrickableListed: bound(k.db, setMaster.rebrickableListed),
    csvLoaded: bound(k.db, setMaster.csvLoaded),
    imageWhereMissing: bound(k.db, setMaster.imageWhereMissing),
    dropCaptureRow: bound(k.db, setMaster.dropCaptureRow),
    rememberSetImageLocal: bound(k.db, catalogImages.rememberSetImageLocal),
    fillSetGaps: bound(k.db, catalogImages.fillSetGaps),
    replacePartColorsImage: bound(k.db, catalogImages.replacePartColorsImage),
    forgetLocalImage: bound(k.db, catalogImages.forgetLocalImage),
  };
}

export type CatalogServices = ReturnType<typeof createCatalog>['catalog'];
export type { BricklinkServices } from './bricklink';
export type { CatalogPiecesServices } from './pieces';
