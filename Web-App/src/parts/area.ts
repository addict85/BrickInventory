import { bound, buildArea, readsTogether, type Inspect } from '../infra/area';
import { Compartments } from '../infra/cache';
import * as queries from './queries';
import * as manualPartsService from './manualParts';
import * as changeColorService from './changeColor';
import { partsJobKinds } from './jobs';
import { access, type PartsDependencies, type PartsContext } from './context';

export type { PartsDependencies, PartsContext } from './context';

export function createParts(a: Omit<PartsDependencies, 'compartments'>, inspect?: Inspect<PartsContext>) {
  return buildArea(
    { ...a, compartments: new Compartments() },
    access,
    (k: PartsContext) => ({
      // Reads with several queries run in one transaction per request (one connection, one proof).
      partColors: bound(k)(readsTogether(queries.partColorsQuery)),
      readParts: bound(k)(queries.partsQuery),
      partCategories: bound(k)(readsTogether(queries.partCategoriesQuery)),
      partStats: bound(k)(readsTogether(queries.partStatsQuery)),
      readManualParts: bound(k)(queries.manualPartsList),
      ownedQuantities: bound(k)(queries.ownedQuantitiesQuery),
      blColorMap: bound(k)(queries.blColorMapQuery),
      addManualPart: bound(k)(manualPartsService.addManualPart),
      changeManualPart: bound(k)(manualPartsService.changeManualPart),
      guardedPartWrite: bound(k)(manualPartsService.guardedPartWrite),
      partStillAt: bound(k)(manualPartsService.partStillAt),
      partAcquisitions: bound(k)(manualPartsService.listPartAcquisitions),
      importPartsCsv: bound(k)(manualPartsService.importPartsCsv),
      changePartColor: bound(k)(changeColorService.changePartColor),
      jobKinds: () => partsJobKinds(k),
    }),
    inspect,
  );
}

export type PartsServices = ReturnType<typeof createParts>;
