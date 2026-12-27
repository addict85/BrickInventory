/** The order of the routers here is not critical: no path pattern and no middleware of one router hits a path of
 * another, so a new router can go anywhere. Within a router it matters (fixed paths before `:setNumber` in sets.ts). */
import { buildSetsRouter, postSets, putMissingParts, putSets } from './sets';
import { buildSetsStorageRouter } from './setsStorage';
import { buildSetsImportRouter } from './setsImport';
import { buildSetsInstructionsRouter } from './setsInstructions';
import { buildPdfRouter } from './pdf';
import { buildAcquisitionsRouter } from './acquisitions';
import { buildPartsRouter, deleteParts, postParts, putParts } from './parts';
import { buildMinifigsRouter, deleteMinifigs, postMinifigs, putMinifigs } from './minifigs';
import { buildFinanceRouter } from './finance';
import { buildSettingsRouter } from './settings';
import { buildAdminRouter } from './admin';
import { buildMiscRouter } from './misc';
import { buildCatalogRouter } from './catalog';
import { buildWantedRouter, deleteWanted, postWanted } from './wanted';
import { buildOutboxRouter } from './outbox';
import { buildVouchersRouter } from './vouchers';
import { buildTrashRouter } from './trash';
import { buildDeviceRouter } from './device';
import { buildSetupRouter } from './setup';
import { buildSharesRouter } from './shares';
import { buildShareGuestRouter } from './shareGuest';
import { contractRouter } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';

export function buildApiRouter(
  d: Pick<
    Services,
    | 'settings'
    | 'mail'
    | 'jobQueue'
    | 'jobAdmin'
    | 'household'
    | 'devices'
    | 'account'
    | 'login'
    | 'accesses'
    | 'accountAdmin'
    | 'profile'
    | 'catalog'
    | 'bricklink'
    | 'catalogSync'
    | 'instructions'
    | 'externalSources'
    | 'images'
    | 'finances'
    | 'priceAlerts'
    | 'inventory'
    | 'storageLocations'
    | 'inventoryTrash'
    | 'sets'
    | 'setCsvImport'
    | 'setPrices'
    | 'setChanges'
    | 'setMissing'
    | 'parts'
    | 'minifigs'
    | 'wanted'
    | 'vouchers'
    | 'collection'
    | 'management'
    | 'instanceSetup'
    | 'shares'
    | 'guestViews'
    | 'config'
    | 'clock'
    | 'throttle'
    | 'idempotency'
  >,
) {
  const router = contractRouter('/api/v2', null);

  router.attachOne(buildSetupRouter(d)); // /setup/state (public)
  router.attachOne(buildPdfRouter(d)); // /sets/partslist-pdf/*
  router.attachOne(buildSetsRouter(d)); // /sets, /sets/barcode, /sets/:setNumber/*
  router.attachOne(buildSetsStorageRouter(d)); // /storage, /alerts, /sets/:setNumber/{storage,alert}
  router.attachOne(buildSetsImportRouter(d)); // /sets/import/csv/*, /sets/add-stream, /sets/:setNumber/parts
  router.attachOne(buildSetsInstructionsRouter(d)); // /sets/:setNumber/instructions/*
  router.attachOne(buildAcquisitionsRouter(d)); // purchase price acquisitions for sets/parts/minifigs
  router.attachOne(buildPartsRouter(d));
  router.attachOne(buildMinifigsRouter(d));
  router.attachOne(buildFinanceRouter(d));
  router.attachOne(buildSettingsRouter(d)); // /settings — settings, accesses, household
  router.attachOne(buildAdminRouter(d));
  router.attachOne(buildCatalogRouter(d)); // /catalog/* — Rebrickable catalog (browse/search)
  router.attachOne(buildWantedRouter(d)); // /wanted — wanted list (own table, see 0021)
  router.attachOne(buildVouchersRouter(d)); // /vouchers — vouchers (own table, see 0026)
  router.attachOne(buildTrashRouter(d)); // /trash — deleted items (see 0041)
  router.attachOne(buildDeviceRouter(d)); // /device — the app's device key and step approval (see 0103)
  router.attachOne(buildSharesRouter(d)); // /shares — the owner's read-only shares
  router.attachOne(buildShareGuestRouter(d)); // /share — the guest of a share (access 'guest')
  // /outbox/batch — the app's waiting edits in one request, each through the handler its own route uses.
  router.attachOne(
    buildOutboxRouter(d, {
      'POST /api/v2/sets': req => postSets(d, req),
      'PUT /api/v2/sets/:setNumber': req => putSets(d, req),
      'PUT /api/v2/sets/:setNumber/missing-parts': req => putMissingParts(d, req),
      'POST /api/v2/wanted': req => postWanted(d, req),
      'DELETE /api/v2/wanted/:setNumber/:condition': req => deleteWanted(d, req),
      'POST /api/v2/parts': req => postParts(d, req),
      'PUT /api/v2/parts/:partNumber/:colorId': req => putParts(d, req),
      'DELETE /api/v2/parts/:partNumber/:colorId': req => deleteParts(d, req),
      'POST /api/v2/minifigs': req => postMinifigs(d, req),
      'PUT /api/v2/minifigs/:figNumber': req => putMinifigs(d, req),
      'DELETE /api/v2/minifigs/:figNumber': req => deleteMinifigs(d, req),
    }),
  );
  router.attachOne(buildMiscRouter(d)); // /stats + endpoint overview under /
  return router;
}
