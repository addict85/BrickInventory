/** The catalog pieces facade: parts, colors and figures of the catalog and the contents of its sets,
 * as the sync and manual entries remember them, with their local images. */
import type { Database } from '../../../db/database';
import { bindAll, buildArea, type Inspect } from '../../infra/area';
import { access, type CatalogContext, type CatalogDependencies } from '../context';
import * as catalogMaintenance from './catalogMaintenance';

export function createCatalogPieces(a: CatalogDependencies, inspect?: Inspect<CatalogContext>) {
  return buildArea(
    a,
    (db: Database) => access(db, a.readContract),
    (k: CatalogContext) => ({
      ...bindAll(k, catalogMaintenance),
    }),
    inspect,
  );
}

export type CatalogPiecesServices = ReturnType<typeof createCatalogPieces>;
