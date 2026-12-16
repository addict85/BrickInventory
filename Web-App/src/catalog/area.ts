/** The area's factory: services as a closure over k (buildArea, src/infra/area.ts). Whoever holds a lock connection of their own calls the repository directly with it. */
import type { Db } from '../../db/database';
import { bound, buildArea, type Inspect } from '../infra/area';
import { Compartments } from '../infra/cache';
import * as blMappingService from './blMapping';
import * as bricklinkLink from './bricklinkLink';
import * as bricklinkPrices from './bricklinkPrices';
import * as service from './service';
import * as colors from './colors';
import * as catalogMaintenance from './catalogMaintenance';
import * as rbInventory from './rbInventory';
import * as rebrickableCatalog from './rebrickableCatalog';
import * as setMaster from './setMaster';
import * as catalogImages from './catalogImages';
import { access, type CatalogDependencies, type CatalogContext } from './context';

export type { CatalogDependencies, CatalogContext } from './context';

export function createCatalog(a: Omit<CatalogDependencies, 'compartments'>, inspect?: Inspect<CatalogContext>) {
  const d = buildArea(
    { ...a, compartments: new Compartments() },
    (db: Db) => access(db, a.readContract),
    catalogServices,
    inspect,
  );
  return d;
}

function catalogServices(k: CatalogContext) {
  return {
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
    catalogMeta: bound(k)(service.catalogMeta),
    yearDistribution: bound(k)(service.yearDistribution),
    catalogPage: bound(k)(service.catalogPage),
    catalogLoaded: bound(k)(service.catalogLoaded),
    catalogSet: bound(k)(service.catalogSet),
    catalogFacts: bound(k)(service.catalogFacts),
    checkMissingSet: bound(k)(service.checkMissingSet),
    colorList: bound(k)(colors.colorList),
    rememberPart: bound(k)(catalogMaintenance.rememberPart),
    rememberPartColor: bound(k)(catalogMaintenance.rememberPartColor),
    rememberMinifig: bound(k)(catalogMaintenance.rememberMinifig),
    rememberSetMinifigs: bound(k)(catalogMaintenance.rememberSetMinifigs),
    rememberSetPart: bound(k)(catalogMaintenance.rememberSetPart),
    rememberSetPartRows: bound(k)(catalogMaintenance.rememberSetPartRows),
    rememberSetPartQuantities: bound(k)(catalogMaintenance.rememberSetPartQuantities),
    rememberMinifigs: bound(k)(catalogMaintenance.rememberMinifigs),
    rememberMinifigImageAddress: bound(k)(catalogMaintenance.rememberMinifigImageAddress),
    setPartImageLocal: bound(k)(catalogMaintenance.setPartImageLocal),
    setMinifigImageLocal: bound(k)(catalogMaintenance.setMinifigImageLocal),
    catalogPart: bound(k)(catalogMaintenance.catalogPart),
    catalogMinifig: bound(k)(catalogMaintenance.catalogMinifig),
    inventoryForCandidates: bound(k)(rbInventory.inventoryForCandidates),
    newestInventory: bound(k)(rbInventory.newestInventory),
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

export type CatalogServices = ReturnType<typeof createCatalog>;
