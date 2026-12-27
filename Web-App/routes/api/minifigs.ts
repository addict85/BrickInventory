import { viewOf, accessGuards, accountGate } from '../../src/account/http';
import { normalizeLocation } from '../../src/inventory';
import { csvReceive } from '../../src/http/fileUpload';
import type { CsvImportReport } from '../../src/contract/csvFormat';
import { pageByCursor, rowIdentity } from '../../src/infra/page';
import { Degradations } from '../../src/infra/result';
import { contractRouter, ifMatchOf, type ContractRequest } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';
import { failDomain, notFound } from '../../src/infra/errorTexts';
import { DEFAULT_CURRENCY } from '../../src/contract/currencies';

export type MinifigsDeps = Pick<
  Services,
  | 'settings'
  | 'jobQueue'
  | 'household'
  | 'account'
  | 'login'
  | 'accesses'
  | 'finances'
  | 'inventory'
  | 'storageLocations'
  | 'minifigs'
  | 'collection'
>;

export async function postMinifigs(d: MinifigsDeps, req: ContractRequest<'POST /api/v2/minifigs'>) {
  const owner = await d.household.writeTarget(req.apiUser.user_id, req.input.owner_user_id);
  const result = await d.minifigs.addManualMinifig(owner, req.input);
  return { ...result };
}

export async function putMinifigs(d: MinifigsDeps, req: ContractRequest<'PUT /api/v2/minifigs/:figNumber'>) {
  // Without the parameter the own account.
  const owner = await d.household.writeTarget(req.apiUser.user_id, req.queryArgs.owner, 'no_account_access');
  const r = await d.minifigs.updateManualMinifig(owner, req.pathArgs.figNumber, req.input, ifMatchOf(req));
  return { ...r };
}

export async function deleteMinifigs(d: MinifigsDeps, req: ContractRequest<'DELETE /api/v2/minifigs/:figNumber'>) {
  // Without the parameter the own account.
  const owner = await d.household.writeTarget(req.apiUser.user_id, req.queryArgs.owner, 'no_account_access');
  const deleted = await d.collection.deleteMinifig(owner, req.pathArgs.figNumber, ifMatchOf(req));
  if (deleted === null) notFound('minifig_not_manual');
  return { trash: [deleted] };
}

export function buildMinifigsRouter(d: MinifigsDeps) {
  const router = contractRouter('/api/v2', accessGuards(d));

  router.endpoint('GET /api/v2/minifigs', async req => {
    // Without page_size unchanged behavior — the Android app calls it that way.
    const r = await d.minifigs.readMinifigs(viewOf(req), req.queryArgs);
    return {
      figs: r.figs,
      total: r.total,
      ...('next_cursor' in r ? { next_cursor: r.next_cursor } : {}),
      ...('changes_cursor' in r ? { changes_cursor: r.changes_cursor } : {}),
    };
  });

  /** The app's offline minifigure list catches up with one call instead of the whole list again. */
  router.endpoint('GET /api/v2/minifigs/changes', async req => {
    const q = req.queryArgs;
    return { ...(await d.minifigs.readMinifigsChanges(viewOf(req), q.since, q.source)) };
  });

  router.endpoint('POST /api/v2/minifigs', req => postMinifigs(d, req));
  router.endpoint('PUT /api/v2/minifigs/:figNumber', req => putMinifigs(d, req));

  // Hits all rows of the minifig in the write scope: the minifig is meant, not a row.
  router.endpoint('PUT /api/v2/minifigs/:figNumber/storage', async req => {
    const location = normalizeLocation(req.input.storage);
    const n = await d.storageLocations.setLocation(
      'fig',
      { writer: req.apiUser.user_id },
      [req.pathArgs.figNumber],
      location,
    );
    return { storage: location, changed: n };
  });

  router.endpoint('DELETE /api/v2/minifigs/:figNumber', req => deleteMinifigs(d, req));

  router.endpoint('GET /api/v2/minifigs/manual', async req => {
    const degradations = new Degradations();
    const all = await d.minifigs.readManualMinifigs(
      viewOf(req),
      req.apiUser.user_id,
      { search: req.queryArgs.search ?? '' },
      degradations,
    );
    const { entries: figs, ...page } = pageByCursor(all, req.queryArgs, rowIdentity);
    return { figs, ...page, ...degradations.detail() };
  });

  /** The same grouping as the list, so metric and list agree. */
  router.endpoint('GET /api/v2/minifigs/stats', async req => {
    const stats = await d.minifigs.minifigStats(viewOf(req));
    return { stats };
  });

  router.endpoint('GET /api/v2/minifigs/:figNumber/price-history', async req => {
    const uid = req.apiUser.user_id;
    const currency = await d.settings.userValue(uid, 'currency', DEFAULT_CURRENCY);
    // Scope: without scopeIds() no acquisition would be found for a minifig of the sub-account.
    const data = await d.finances.priceHistoryMinifig(viewOf(req), req.pathArgs.figNumber, currency);
    return { ...data };
  });

  router.endpoint('GET /api/v2/minifigs/:figNumber/parts', async req => {
    return await d.minifigs.partsOfMinifig(req.pathArgs.figNumber);
  });

  router.endpoint('POST /api/v2/minifigs/import/csv', accountGate('upload'), csvReceive.single('file'), async req => {
    if (!req.file) failDomain('invalid', 'no_file');
    return await d.collection.runImport<CsvImportReport>(req.apiUser.user_id, 'minifigs_csv', {
      text: req.file.buffer.toString('utf-8'),
    });
  });

  // The same query as for parts (src/inventory/shared.ts), in the household's scope.
  router.endpoint('GET /api/v2/minifigs/:figNumber/sets', async req => {
    const uids = viewOf(req);
    const { item, sets } = await d.inventory.usingSets(uids, 'minifigs', {
      fig_number: req.pathArgs.figNumber,
    });
    return { item, sets };
  });
  return router;
}
