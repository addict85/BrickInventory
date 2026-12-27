import { viewOf, accessGuards, accountGate } from '../../src/account/http';
import { csvReceive } from '../../src/http/fileUpload';
import type { CsvImportReport } from '../../src/contract/csvFormat';
import { normalizeLocation } from '../../src/inventory';
import { Degradations } from '../../src/infra/result';
import { contractRouter, ifMatchOf, type ContractRequest } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';
import { failDomain, notFound } from '../../src/infra/errorTexts';
import { DEFAULT_CURRENCY } from '../../src/contract/currencies';

export type PartsDeps = Pick<
  Services,
  | 'settings'
  | 'jobQueue'
  | 'household'
  | 'account'
  | 'login'
  | 'accesses'
  | 'catalog'
  | 'finances'
  | 'inventory'
  | 'storageLocations'
  | 'parts'
  | 'collection'
>;

export function buildPartsRouter(d: PartsDeps) {
  const router = contractRouter('/api/v2', accessGuards(d));
  router.endpoint('GET /api/v2/parts', req => getParts(d, req));
  router.endpoint('GET /api/v2/parts/changes', req => getPartsChanges(d, req));
  router.endpoint('GET /api/v2/parts/categories', req => getPartsCategories(d, req));
  router.endpoint('POST /api/v2/parts/import/csv', accountGate('upload'), csvReceive.single('file'), req =>
    postPartsImportCsv(d, req),
  );
  router.endpoint('GET /api/v2/parts/brick-colors', () => getPartsBrickColors(d));
  router.endpoint('POST /api/v2/parts', req => postParts(d, req));
  router.endpoint('PUT /api/v2/parts/:partNumber/:colorId', req => putParts(d, req));
  router.endpoint('PUT /api/v2/parts/:partNumber/:colorId/color', req => putPartsColor(d, req));
  router.endpoint('DELETE /api/v2/parts/:partNumber/:colorId', req => deleteParts(d, req));
  router.endpoint('GET /api/v2/parts/bl-color-map', () => getPartsBlColorMap(d));
  router.endpoint('POST /api/v2/parts/owned', req => postPartsOwned(d, req));
  router.endpoint('PUT /api/v2/parts/:partNumber/:colorId/storage', req => putPartsStorage(d, req));
  router.endpoint('GET /api/v2/parts/manual', req => getPartsManual(d, req));
  router.endpoint('GET /api/v2/parts/colors', req => getPartsColors(d, req));
  router.endpoint('GET /api/v2/parts/stats', req => getPartsStats(d, req));
  router.endpoint('GET /api/v2/parts/:partNumber/:colorId/price-history', req => getPartsPriceHistory(d, req));
  router.endpoint('GET /api/v2/parts/:partNumber/:colorId/sets', req => getPartsSets(d, req));
  return router;
}

async function getParts(d: PartsDeps, req: ContractRequest<'GET /api/v2/parts'>) {
  const result = await d.parts.readParts(viewOf(req), req.queryArgs);
  // page_size: the value ACTUALLY used, not the one requested.
  return { page: req.queryArgs.page ?? 1, ...result };
}

/** The app's offline parts list catches up with one call instead of every page again. */
async function getPartsChanges(d: PartsDeps, req: ContractRequest<'GET /api/v2/parts/changes'>) {
  return { ...(await d.parts.readPartsChanges(viewOf(req), req.queryArgs.since)) };
}

async function getPartsCategories(d: PartsDeps, req: ContractRequest<'GET /api/v2/parts/categories'>) {
  // The same scope as the color list, otherwise two lists of the same
  // view would filter over different accounts.
  const uids = viewOf(req);
  return { categories: await d.parts.partCategories(uids) };
}

async function postPartsImportCsv(d: PartsDeps, req: ContractRequest<'POST /api/v2/parts/import/csv'>) {
  if (!req.file) failDomain('invalid', 'no_file');
  return await d.collection.runImport<CsvImportReport>(req.apiUser.user_id, 'parts_csv', {
    text: req.file.buffer.toString('utf-8'),
  });
}

async function getPartsBrickColors(d: PartsDeps) {
  const colors = await d.catalog.colorList();
  return { colors };
}

export async function postParts(d: PartsDeps, req: ContractRequest<'POST /api/v2/parts'>) {
  // writeTargetOrNull checks the DIRECTION (main account → own sub-account),
  // not merely the membership in the scope.
  const owner = await d.household.writeTarget(req.apiUser.user_id, req.input.owner_user_id);
  const result = await d.parts.addManualPart(owner, req.input);
  return { ...result };
}

export async function putParts(d: PartsDeps, req: ContractRequest<'PUT /api/v2/parts/:partNumber/:colorId'>) {
  // The view says whose card is meant; without the parameter the main account would
  // change its own row on the child's card.
  const owner = await d.household.writeTarget(req.apiUser.user_id, req.queryArgs.owner, 'no_account_access');
  const { partNumber, colorId } = req.pathArgs;
  // With a quantity change the response carries the quantity afterwards (with quantity_delta
  // the client would not know it otherwise).
  const r = await d.parts.changeManualPart(owner, partNumber, colorId, req.input, ifMatchOf(req));
  return { ...r };
}

// An address of its own: the color is already part of the address of PUT /parts/:partNumber/:colorId.
async function putPartsColor(d: PartsDeps, req: ContractRequest<'PUT /api/v2/parts/:partNumber/:colorId/color'>) {
  const owner = await d.household.writeTarget(req.apiUser.user_id, req.queryArgs.owner, 'no_account_access');
  // The new color must be present: V.colorId() would turn missing into "no color",
  // a silent clearing with a success message.
  const newColor = req.input.color_id;
  if (newColor == null || newColor < 0) failDomain('invalid', 'color_required');
  const result = await d.parts.changePartColor(owner, req.pathArgs.partNumber, req.pathArgs.colorId, newColor, {
    color_name: req.input.color_name ?? null,
    color_hex: req.input.color_hex ?? null,
  });
  return { ...result };
}

export async function deleteParts(d: PartsDeps, req: ContractRequest<'DELETE /api/v2/parts/:partNumber/:colorId'>) {
  // Without the parameter the own account — unchanged for clients that do not know it.
  const owner = await d.household.writeTarget(req.apiUser.user_id, req.queryArgs.owner, 'no_account_access');
  const { partNumber, colorId } = req.pathArgs;
  const deleted = await d.collection.deletePart(owner, partNumber, colorId, ifMatchOf(req));
  if (deleted === null) notFound('part_not_manual');
  return { trash: [deleted] };
}

async function getPartsBlColorMap(d: PartsDeps) {
  const result = await d.parts.blColorMap();
  return { ...result };
}

/** Per part-color pair `total` (scope) and `loose` (not in a set); which number applies is decided by the human. */
async function postPartsOwned(d: PartsDeps, req: ContractRequest<'POST /api/v2/parts/owned'>) {
  const parts = req.input.parts ?? [];
  return { holding: await d.parts.ownedQuantities(viewOf(req), parts) };
}

/** Hits ALL rows of the part-color pair: whoever enters "Box 3" means the part, not one of its set rows. */
async function putPartsStorage(d: PartsDeps, req: ContractRequest<'PUT /api/v2/parts/:partNumber/:colorId/storage'>) {
  const location = normalizeLocation(req.input.storage);
  const n = await d.storageLocations.setLocation(
    'part',
    { writer: req.apiUser.user_id },
    [req.pathArgs.partNumber, req.pathArgs.colorId],
    location,
  );
  return { storage: location, changed: n };
}

async function getPartsManual(d: PartsDeps, req: ContractRequest<'GET /api/v2/parts/manual'>) {
  const degradations = new Degradations();
  const { entries: parts, ...page } = await d.parts.readManualParts(
    viewOf(req),
    req.apiUser.user_id,
    {
      search: req.queryArgs.search,
      searchAlso: req.queryArgs.search_also,
      storage: req.queryArgs.storage,
      page: req.queryArgs.page,
      page_size: req.queryArgs.page_size,
    },
    degradations,
  );
  return { parts, ...page, ...degradations.detail() };
}

async function getPartsColors(d: PartsDeps, req: ContractRequest<'GET /api/v2/parts/colors'>) {
  return { colors: await d.parts.partColors(viewOf(req)) };
}

async function getPartsStats(d: PartsDeps, req: ContractRequest<'GET /api/v2/parts/stats'>) {
  const stats = await d.parts.partStats(viewOf(req));
  return { stats };
}

// The same implementation as for the webapp; it sits at the bottom so fixed paths match first.
async function getPartsPriceHistory(
  d: PartsDeps,
  req: ContractRequest<'GET /api/v2/parts/:partNumber/:colorId/price-history'>,
) {
  const uid = req.apiUser.user_id;
  const currency = await d.settings.userValue(uid, 'currency', DEFAULT_CURRENCY);
  const data = await d.finances.priceHistoryPart(viewOf(req), req.pathArgs.partNumber, req.pathArgs.colorId, currency);
  return { ...data };
}

// In the scope, so the list fits the part list one comes from.
async function getPartsSets(d: PartsDeps, req: ContractRequest<'GET /api/v2/parts/:partNumber/:colorId/sets'>) {
  const uids = viewOf(req);
  const { item, sets } = await d.inventory.usingSets(uids, 'parts', {
    part_number: req.pathArgs.partNumber,
    color_id: req.pathArgs.colorId,
  });
  return { item, sets };
}
