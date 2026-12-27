/** Storage locations and price alerts of the sets; paths of their own, hence independent of the order in sets.ts. */
import { viewOf, accessGuards, accountGate } from '../../src/account/http';
import { csvReceive } from '../../src/http/fileUpload';
import { conditionOf } from '../../src/contract/input';
import { contractRouter } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';
import { failDomain } from '../../src/infra/errorTexts';

export function buildSetsStorageRouter(
  d: Pick<
    Services,
    | 'account'
    | 'login'
    | 'accesses'
    | 'finances'
    | 'priceAlerts'
    | 'inventory'
    | 'storageLocations'
    | 'sets'
    | 'setPrices'
    | 'settings'
  >,
) {
  const router = contractRouter('/api/v2', accessGuards(d));

  router.endpoint('PUT /api/v2/sets/:setNumber/storage', async req => {
    const { location, n } = await d.sets.setLocationForSet(
      req.apiUser.user_id,
      req.pathArgs.setNumber,
      req.input.storage,
    );
    return { storage: location, changed: n };
  });

  /** An alert belongs to exactly ONE account: whoever sets a threshold wants to be
   * notified personally. Hence `user_id` instead of scopeIds() — here that is the rule. */
  router.endpoint('GET /api/v2/sets/:setNumber/alert', async req => {
    return { alerts: await d.setPrices.readSetAlerts(req.apiUser.user_id, req.pathArgs.setNumber) };
  });

  router.endpoint('PUT /api/v2/sets/:setNumber/alert', async req => {
    const alarm = await d.setPrices.setPriceAlert(req.apiUser.user_id, req.pathArgs.setNumber, req.input || {});
    return { alert: alarm };
  });

  router.endpoint('DELETE /api/v2/sets/:setNumber/alert', async req => {
    const n = await d.setPrices.deletePriceAlert(
      req.apiUser.user_id,
      req.pathArgs.setNumber,
      req.queryArgs.condition ? conditionOf(req.queryArgs.condition) : undefined,
    );
    return { removed: n };
  });

  // Fetch instead of push; without account filter, an alert belongs to one account.
  router.endpoint('GET /api/v2/alerts/pending', async req => {
    const r = await d.priceAlerts.triggeredSince(req.apiUser.user_id, req.queryArgs.since);
    return { alerts: r.alerts, now: r.now };
  });

  // What is set; triggered ones: /alerts/pending.
  router.endpoint('GET /api/v2/alerts', async req => {
    const [alerts, access] = await Promise.all([
      d.priceAlerts.allAlerts(req.apiUser.user_id),
      d.settings.globalValue('bricklink_consumer_key'),
    ]);
    return { alerts, bricklink_access: !!access };
  });

  router.endpoint('POST /api/v2/alerts/import/csv', accountGate('upload'), csvReceive.single('file'), async req => {
    if (!req.file) failDomain('invalid', 'no_file');
    return await d.setPrices.startAlarmCsvImport(req.apiUser.user_id, req.file.buffer.toString('utf-8'));
  });

  router.endpoint('GET /api/v2/storage/locations', async req => {
    return await d.sets.locationsWithDefault(req.apiUser.user_id, req.queryArgs.owner);
  });

  /** `{ id: null }` turns the default off — one endpoint, because it is a setting with exactly one value. */
  router.endpoint('PUT /api/v2/storage/default', async req => {
    // If the field is missing, the client means the same as null.
    return { preset: await d.storageLocations.setDefault(req.apiUser.user_id, req.input.id ?? null) };
  });

  router.endpoint('POST /api/v2/storage/locations', async req => {
    const account = await d.storageLocations.storageWriteAccount(
      req.apiUser.user_id,
      req.queryArgs.owner ?? req.input.owner,
    );
    const { location, was_new } = await d.storageLocations.createStorage(account, req.input.name);
    if (!was_new) failDomain('conflict', 'storage_duplicate');
    return { location };
  });

  router.endpoint('PUT /api/v2/storage/locations/:id', async req => {
    const account = await d.storageLocations.storageWriteAccount(
      req.apiUser.user_id,
      req.queryArgs.owner ?? req.input.owner,
    );
    return { location: await d.storageLocations.renameStorage(account, req.pathArgs.id, req.input.name) };
  });

  router.endpoint('DELETE /api/v2/storage/locations/:id', async req => {
    const account = await d.storageLocations.storageWriteAccount(req.apiUser.user_id, req.queryArgs.owner);
    await d.storageLocations.deleteStorage(account, req.pathArgs.id);
    return {};
  });

  // Spans sets and parts, belongs to no family.
  router.endpoint('GET /api/v2/storage', async req => {
    const ids = viewOf(req);
    return { locations: await d.storageLocations.storages(ids) };
  });
  return router;
}
