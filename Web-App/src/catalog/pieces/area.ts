/** The catalog pieces facade: parts, colors and figures of the catalog and the contents of its sets,
 * as the sync and manual entries remember them, with their local images. */
import type { Db } from '../../../db/database';
import { bound, buildArea, type Inspect } from '../../infra/area';
import { access, type CatalogContext, type CatalogDependencies } from '../context';
import * as catalogMaintenance from './catalogMaintenance';

export function createCatalogPieces(a: CatalogDependencies, inspect?: Inspect<CatalogContext>) {
  return buildArea(
    a,
    (db: Db) => access(db, a.readContract),
    (k: CatalogContext) => ({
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
    }),
    inspect,
  );
}

export type CatalogPiecesServices = ReturnType<typeof createCatalogPieces>;
