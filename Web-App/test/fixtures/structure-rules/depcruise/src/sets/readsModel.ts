// expect: read-model-implemented-by-owner
import type { CatalogReadModel } from '../catalog/readModel';
export const x: CatalogReadModel = { count: () => 0 };
