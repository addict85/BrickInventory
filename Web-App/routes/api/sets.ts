/** /api/v2/sets — create, read, change and delete a set. Storage and alerts,
 * import and instructions hang beside it as routers of their own (index.ts). The work lives in src/sets/. */
import { viewOf, accessGuards } from '../../src/account/http';
import { contractRouter, type ContractRequest } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';
import { failDomain, notFound } from '../../src/infra/errorTexts';

export type SetsDeps = Pick<
  Services,
  'household' | 'account' | 'login' | 'accesses' | 'sets' | 'setPrices' | 'setChanges' | 'setMissing' | 'finances'
>;

/** The same implementation as /api/finance/price-history (src/finances/priceHistory.ts). Without access to the
 * price service a price alert can never fire: the detail explains that instead of showing its fields. */
async function setPriceHistory(d: SetsDeps, req: ContractRequest<'GET /api/v2/sets/:setNumber/price-history'>) {
  const sn = req.pathArgs.setNumber;
  const [history, access] = await Promise.all([
    d.setPrices.setPriceHistory(req.apiUser.user_id, viewOf(req), sn, req.queryArgs.conditions),
    d.finances.priceServiceAccess(),
  ]);
  return { set_number: sn, ...history, bricklink_access: access.access };
}

export async function postSets(d: SetsDeps, req: ContractRequest<'POST /api/v2/sets'>) {
  const e = req.input;
  // A job fetches catalog, image and market price; the response says so with `supplement`.
  const r = await d.sets.acquireSet({
    requester: req.apiUser.user_id,
    requestedOwner: e.owner_user_id,
    setNumber: e.set_number,
    quantity: e.quantity ?? 1,
    purchasePrice: e.purchase_price ?? null,
    condition: e.condition?.toUpperCase() ?? null,
    storage: e.storage ?? null,
    recordedAt: e.date ?? null,
    currency: e.currency ?? null,
    strict: true,
  });
  const { owner: _owner, ...reply } = r.action === 'added' ? r : { ...r, owner: null };
  return { ...reply };
}

export async function putSets(d: SetsDeps, req: ContractRequest<'PUT /api/v2/sets/:setNumber'>) {
  const e = req.input;
  if (
    e.quantity === undefined &&
    e.quantity_delta === undefined &&
    e.purchase_price === undefined &&
    e.condition === undefined
  ) {
    failDomain('invalid', 'acquisition_fields');
  }
  // The response carries the total quantity AFTER the change: a decrease capped
  // at 0 yields a different number than the one sent.
  const r = await d.sets.changeSet(req.apiUser.user_id, req.pathArgs.setNumber, req.input);
  return { ...(r || {}) };
}

export function putMissingParts(d: SetsDeps, req: ContractRequest<'PUT /api/v2/sets/:setNumber/missing-parts'>) {
  return d.setMissing.writeMissingParts(req.apiUser.user_id, req.pathArgs.setNumber, req.input);
}

export function buildSetsRouter(d: SetsDeps) {
  const router = contractRouter('/api/v2', accessGuards(d));

  // ── Fixed paths BEFORE the paths with :setNumber ─────────────────────────────
  // Otherwise Express reads "info" or "exists" as a set number.

  router.endpoint('GET /api/v2/sets/info/:setNumber', async req => {
    return await d.sets.setInfoForAccount(req.apiUser.user_id, req.pathArgs.setNumber);
  });

  /** Only the scope of the asking account (own account or household). */
  router.endpoint('GET /api/v2/sets/exists/:setNumber', async req => {
    return d.sets.setPresent(req.apiUser.user_id, req.pathArgs.setNumber);
  });

  /** The app's offline set list catches up with one call instead of every page again. */
  router.endpoint('GET /api/v2/sets/changes', async req => {
    return { ...(await d.setChanges.readSetsChanges(viewOf(req), req.queryArgs.since)) };
  });

  router.endpoint('GET /api/v2/sets/barcode/:barcode', async req => {
    const barcode = req.pathArgs.barcode;
    return (await d.sets.findSetByBarcode(barcode)) ?? notFound('barcode_not_a_set', { barcode });
  });

  router.endpoint('GET /api/v2/sets/:setNumber/parts-list', async req => {
    return await d.sets.partListWithEnrichment(req.pathArgs.setNumber);
  });

  router.endpoint('GET /api/v2/sets/:setNumber/minifigs-list', async req => {
    return await d.sets.minifigListForSet(req.pathArgs.setNumber);
  });

  router.endpoint('GET /api/v2/sets', async req => {
    // Without page_size older apps and scripts get up to SET_UNPAGED_LIMIT rows; `total` then names
    // how many matched, so a cut list is visible.
    const r = await d.sets.readSets(viewOf(req), req.queryArgs);
    // Whole, so a field readSets adds (next_cursor of the keyset pages) reaches the client.
    return { count: r.sets.length, ...r };
  });

  router.endpoint('GET /api/v2/sets/:setNumber/price', async req => {
    const uid = req.apiUser.user_id;
    const sn = req.pathArgs.setNumber;
    // Scope instead of own id: in a household the set often belongs to a sub-account.
    const price = await d.setPrices.setPrice(uid, viewOf(req), sn);
    if (!price) notFound('set_not_found');
    return { ...price };
  });

  router.endpoint('GET /api/v2/sets/:setNumber/price-history', req => setPriceHistory(d, req));

  /** MUST come before /sets/:setNumber: otherwise Express reads "household-members" as a set number. */
  router.endpoint('GET /api/v2/sets/household-members', async req => {
    return { members: await d.household.householdMembers(req.apiUser.user_id) };
  });

  router.endpoint('GET /api/v2/sets/:setNumber', async req => {
    const set = await d.sets.readSet(viewOf(req), req.pathArgs.setNumber);
    if (!set) notFound('set_not_found');
    return { set };
  });

  /** What one copy lacks, as the build list stores it; the list is replaced whole, so a repeat changes nothing. */
  router.endpoint('GET /api/v2/sets/:setNumber/missing-parts', req =>
    d.setMissing.readMissingParts(req.apiUser.user_id, req.pathArgs.setNumber),
  );
  router.endpoint('PUT /api/v2/sets/:setNumber/missing-parts', req => putMissingParts(d, req));

  router.endpoint('POST /api/v2/sets', req => postSets(d, req));
  router.endpoint('PUT /api/v2/sets/:setNumber', req => putSets(d, req));

  /** By default in the whole WRITE scope. */
  router.endpoint('DELETE /api/v2/sets/:setNumber', async req => {
    const trash = await d.sets.deleteSetFor(viewOf(req), req.pathArgs.setNumber);
    if (!trash) notFound('set_not_found');
    return { trash };
  });

  /** The same implementation as the webapp path (src/sets/setMove.ts), so the app does not get rules of its own. */
  router.endpoint('POST /api/v2/sets/:setNumber/move', async req => {
    const e = req.input;
    return await d.sets.moveSet(
      req.apiUser.user_id,
      req.pathArgs.setNumber,
      e.from_user_id,
      e.to_user_id,
      (e.acquisition_ids ?? []).map(Number),
    );
  });
  return router;
}
