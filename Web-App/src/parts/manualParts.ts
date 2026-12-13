/** Here and not in a route, because the session route and the v1 factory both
 * reach for it — a route shouldn't import another route. */
import type { Viewer } from '../household';
import { publicError } from '../infra/error';
import { Degradations, attempts } from '../infra/result';
import { csvSharedFields, csvRowsFromRequest, csvFirst, type CsvRow } from '../contract/csvFormat';
import { quantityRequest, stillAt, withVersionCheck, type IfMatch } from '../inventory';
import { inventoryKey } from '../../db/txLock';
import { NO_COLOR } from '../catalog';
import type { Sources } from '../externalSources';
import * as V0 from '../contract/input';
import { moneyInput } from '../contract/money';
import { failDomain } from '../infra/errorTexts';
import type { PartsContext } from './context';
import { manualPartsList } from './queries';

// One calculation for adding, editing and CSV import; without a value, price/unit stays empty.
export async function manualPartPurchase(
  k: PartsContext,
  uid: number,
  {
    partNumber,
    colorId,
    unitPrice = null,
    condition = null,
  }: { partNumber: string; colorId: number; unitPrice?: unknown; condition?: string | null },
) {
  // The rule lives in src/finances/priceRule.ts; what remains here is only what
  // differs for a PART versus a minifig: the lookup key.
  const r = await k.finances.manualPurchasePrice(uid, { unitPrice, condition }, condition =>
    k.finances.marketPriceWithOrigin(partNumber, colorId, uid, condition),
  );
  return {
    effectiveUnitPrice: r.unitPrice,
    effectivePurchasePrice: r.purchasePrice,
    acquisitionPrice: r.acquisitionPrice,
    effectiveCondition: r.condition,
    // null when there is nothing to flag.
    priceFromState: r.priceFromState,
    estimated: r.estimated,
  };
}

/** One path for the webapp and the app, so purchase price and storage are handled the same everywhere. */
export async function addManualPart(k: PartsContext, uid: number, rawBody: Record<string, unknown>) {
  // Without a given location, the account's default location applies (src/inventory/storageLocation.ts).
  const location = await k.inventory.locationService.locationForNewEntry(uid, rawBody?.storage);
  // The SAME conversion as in the body, on the same input — it cannot drift apart.
  const color = V0.colorId(rawBody?.color_id);
  const result = await addManualPartInternal(k, uid, rawBody);
  if (location && result?.part_number) {
    await k.inventory.locationService.setLocation('part', [uid], [result.part_number, String(color)], location);
  }
  return result;
}

async function addManualPartInternal(k: PartsContext, uid: number, rawBody: Record<string, unknown>) {
  // Every field validated: they get rendered later, and unvalidated they were the
  // server half of a stored-XSS chain. image_url must be https.
  const V = V0;
  const part_number = await k.manualParts.partNumberFromBl(uid, V.numberRequired(rawBody?.part_number, 'part_number'));
  const color_id = V.colorId(rawBody?.color_id);
  const color_name = V.optionalText(rawBody?.color_name, 100);
  const color_hex = V.optionalHex(rawBody?.color_hex);
  const quantity = V.acquisitionQuantity(rawBody?.quantity, 1);
  const condition = V.optionalCondition(rawBody?.condition);
  // moneyInput rejects negative amounts: they would subtract from the finance tab's totals.
  const unit_price = moneyInput(rawBody?.unit_price, 'unit_price');
  // Allows several acquisitions of the same part at different times.
  const acquiredAt = String(rawBody?.acquired_at || '').trim() || null;

  // Validated in this order: with several errors, the first one reports.
  const name = V.optionalText(rawBody?.part_name, 200);
  const image = V.optionalImageUrl(rawBody?.image_url);
  const input = { name, category: V.optionalText(rawBody?.category_name, 100), image };
  const { part_name, found } = await partDescription(k, uid, part_number, color_id, input);

  // Only existence counts: the quantity adds up via a second acquisition.
  if (await manualPartExists(k, uid, part_number, color_id)) {
    await additionalAcquisition(k, uid, part_number, color_id, { condition, unit_price, quantity, acquiredAt });
    return { action: 'updated', part_number };
  }

  // One calculation, the same one used in the CSV import.
  const { acquisitionPrice, effectiveCondition, priceFromState, estimated } = await manualPartPurchase(k, uid, {
    partNumber: part_number,
    colorId: color_id,
    unitPrice: unit_price,
    condition,
  });
  // Without a color code, the color dot in the UI would stay grey.
  const rbColorCode = await k.manualParts.rbColorHex(color_id);

  // Description applies to ALL accounts (catalog), the stock to one.
  await k.catalog.rememberPart(part_number, found?.part_name, found?.category_name);
  await k.catalog.rememberPart(part_number, input.name, input.category, k.db, uid);
  await k.catalog.rememberPartColor(part_number, color_id, null, rbColorCode, found?.image_url);
  await k.catalog.rememberPartColor(part_number, color_id, color_name, color_hex, input.image, null, k.db, uid);

  // Price, condition and quantity live in the acquisition, not on the row.
  await k.inventory.manual.createRow('part', uid, [part_number, color_id]);
  await k.inventory.bookDailyEntry('part', uid, [part_number, color_id], {
    quantity,
    price: acquisitionPrice,
    estimated,
    condition: effectiveCondition,
    createdAt: acquiredAt,
  });

  // `price_from_condition`: the carried-over market price comes from the OTHER
  // condition — carried over, but flagged.
  return { action: 'added', part_number, part_name, price_from_condition: priceFromState };
}

/** Typed and looked-up kept apart: only what Rebrickable returns goes into the shared
 * catalog as verified. Without a name, the own catalog first, then Rebrickable. */
async function partDescription(
  k: PartsContext,
  uid: number,
  part_number: string,
  color_id: number,
  input: { name: string | null; category: string | null; image: string | null },
) {
  let part_name = input.name;
  let image_url = input.image;
  let found: Awaited<ReturnType<Sources['lookupPart']>> | null = null;
  if (part_name) return { part_name, found };

  const hasColor = color_id !== NO_COLOR;
  const local = await k.catalog.catalogPart(part_number, hasColor ? color_id : null, uid);
  if (local) {
    part_name = local.name;
    image_url = image_url || local.image;
  }

  // `hasImage` instead of `image_url`: a local path would fail the URL check, but
  // still proves the fetch has nothing more to get.
  if (!part_name || !(image_url || local?.hasImage)) {
    // Without Rebrickable, the part gets logged with whatever the catalog already knows.
    const fetch = await attempts(
      'parts:lookupPart',
      k.externalSources.sources.lookupPart(part_number, hasColor ? color_id : null),
    );
    found = fetch.ok ? fetch.value : null;
    // `||`: what the catalog already knew stays as-is.
    if (found) part_name = part_name || found.part_name;
  }
  return { part_name, found };
}

/** An already-logged part: just another acquisition; without a condition, the stock's. */
async function additionalAcquisition(
  k: PartsContext,
  uid: number,
  part_number: string,
  color_id: number,
  e: { condition: string | null; unit_price: number | null; quantity: number; acquiredAt: string | null },
) {
  const reCond =
    e.condition && ['N', 'U'].includes(e.condition)
      ? e.condition
      : await k.finances.partState(uid, part_number, color_id);
  const reEntered = e.unit_price;
  const rePrice =
    reEntered !== null ? reEntered : await k.finances.currentPartMarketPrice(part_number, color_id, uid, reCond);

  // One acquisition per day and condition (src/inventory/acquisitions.ts).
  await k.inventory.bookDailyEntry('part', uid, [part_number, color_id], {
    quantity: e.quantity,
    price: (rePrice ?? 0) > 0 ? rePrice : null,
    condition: reCond,
    createdAt: e.acquiredAt,
    estimated: reEntered === null,
  });
}

/** Same path for the webapp and the app. Everything that may ask the market runs first; the writes
 * run in one transaction under the inventory lock, so an If-Match check and the edit it allows are atomic.
 * @returns the resulting quantity, if it was part of the request */
export function changeManualPart(
  k: PartsContext,
  uid: number,
  partNumber: string,
  colorId: number,
  body: Record<string, unknown>,
  ifMatch: IfMatch | null = null,
): Promise<{ quantity?: number; version: string; degraded?: string[] }> {
  return guardedPartWrite(k, uid, partNumber, colorId, ifMatch, body, seen =>
    writeManualPart(k, uid, partNumber, colorId, body, seen),
  );
}

async function writeManualPart(
  k: PartsContext,
  uid: number,
  partNumber: string,
  colorId: number,
  body: Record<string, unknown>,
  seen: string | null,
) {
  const existing = await k.manualParts.manualPartWithCondition(uid, partNumber, colorId);
  if (!existing) failDomain('not_found', 'part_not_manual');

  // If the market price for the new acquisition didn't arrive, `degraded` says so.
  const ab = new Degradations();
  const key = [partNumber, colorId];
  const wish = quantityRequest(body);
  const cond = wish ? await k.settings.conditionForPrice(undefined, existing.condition, uid) : 'N';
  const price = wish
    ? await k.inventory.quantityMarketPrice(
        'part',
        uid,
        key,
        wish,
        () => k.finances.currentPartMarketPrice(partNumber, colorId, uid, cond),
        ab,
      )
    : null;
  // The rule lives in src/finances/priceRule.ts; only the lookup and table are here.
  const unit =
    body.unit_price === undefined
      ? null
      : await k.finances.purchasePriceFromInput(body.unit_price, body.condition, existing.condition, uid, c =>
          k.finances.currentPartMarketPrice(partNumber, colorId, uid, c),
        );
  const newCondition = body.condition != null ? V0.conditionOf(body.condition) : null;

  const locks = [{ account: uid, key: inventoryKey('part', key) }];
  return k.transact(
    async t => {
      stillAt(seen, await t.manualParts.lockedPartVersion(uid, partNumber, colorId));
      const out: { quantity?: number } = {};
      if (wish) out.quantity = await t.inventory.adjustManualQuantity('part', uid, key, wish, cond, price);
      // Into the LATEST acquisition: there NULL means "no price known", the 0 shown
      // on display is formed by the read query.
      if (unit) await t.inventory.setNewest('part', 'preis', unit.unitPrice, uid, key);
      if (newCondition) await t.inventory.setNewest('part', 'zustand', newCondition, uid, key);
      const after = await t.manualParts.manualPartWithCondition(uid, partNumber, colorId);
      return { ...out, version: after?.version ?? existing.version, ...ab.detail() };
    },
    { locks, repeatAtConflict: true },
  );
}

/** If-Match of PUT and DELETE (src/inventory/editVersion.ts); the 409 carries the row as the list shows it.
 * [write] confirms the version in its transaction with partStillAt().
 * @param edit the body of a PUT, null for a DELETE */
export function guardedPartWrite<T>(
  k: PartsContext,
  owner: number,
  partNumber: string,
  colorId: number,
  ifMatch: IfMatch | null,
  edit: Record<string, unknown> | null,
  write: (seen: string | null) => Promise<T>,
): Promise<T> {
  const entry = {
    version: async () => (await k.manualParts.manualPartWithCondition(owner, partNumber, colorId))?.version,
    listRow: async () => {
      const viewer = ifMatch?.viewerId ?? owner;
      const [now] = await manualPartsList(k, [owner], viewer, { exact: { partNumber, colorId } });
      return now;
    },
  };
  return withVersionCheck(ifMatch, edit, entry, write);
}

/** For a write in another area's transaction: locks the row and confirms the version the check judged.
 * Locks without If-Match too: a second delete would otherwise copy the row into the trash once more. */
export async function partStillAt(
  k: PartsContext,
  owner: number,
  partNumber: string,
  colorId: number,
  seen: string | null,
) {
  if (!k.db.inTransaction()) throw new Error('partStillAt outside the writing transaction');
  stillAt(seen, await k.manualParts.lockedPartVersion(owner, partNumber, colorId));
}

export async function listPartAcquisitions(
  k: PartsContext,
  uidChoice: Viewer | number[],
  partNumber: string,
  colorId: string | number,
) {
  const uid = await k.household.scopeFrom(uidChoice);
  // The VIEWPOINT: each row comes with its owner, otherwise the picker in the
  // dialog wouldn't know what it's choosing from.
  return k.manualParts.partAcquisitions(uid, partNumber, V0.colorId(colorId));
}

function manualPartExists(
  k: PartsContext,
  uid: number,
  partNumber: string,
  colorId: number,
): Promise<{ id: number } | undefined> {
  return k.manualParts.manualPartRow(uid, partNumber, colorId);
}

type PartImportResult = { part_number: string; action: string; error?: string };

async function partInfo(k: PartsContext, partNumber: string, colorId: number, typedName: string | null) {
  if (typedName) return { partName: typedName, imageUrl: null, categoryName: null };
  const fetch = await attempts(
    'parts:import-lookupPart',
    k.externalSources.sources.lookupPart(partNumber, colorId === NO_COLOR ? null : colorId),
  );
  const info = fetch.ok ? fetch.value : null;
  return {
    partName: info ? info.part_name : null,
    imageUrl: info ? info.image_url : null,
    categoryName: info ? info.category_name : null,
  };
}

async function importPartRow(
  k: PartsContext,
  uid: number,
  row: CsvRow,
  partNumber: string,
  colorId: number,
): Promise<PartImportResult> {
  // biome-ignore lint/plugin/german-names: CSV headers of earlier exports
  const colorName = csvFirst(row, 'color_name', 'Farbe') || null;
  const { quantity: qty, price: unitPrice, recordedAt: acquiredAt, condition: rawCondition } = csvSharedFields(row);
  const typed = row.part_name || row.Name || null;
  const { partName, imageUrl, categoryName } = await partInfo(k, partNumber, colorId, typed);
  const { acquisitionPrice, effectiveCondition, estimated } = await manualPartPurchase(k, uid, {
    partNumber,
    colorId,
    unitPrice,
    condition: rawCondition,
  });
  const acquisition = {
    quantity: qty,
    price: acquisitionPrice,
    estimated,
    condition: effectiveCondition || 'N',
    createdAt: acquiredAt || k.clock.date().toISOString().slice(0, 10),
  };
  if (await manualPartExists(k, uid, partNumber, colorId)) {
    await k.inventory.bookDailyEntry('part', uid, [partNumber, colorId], acquisition);
    return { part_number: partNumber, action: 'updated' };
  }
  // Catalog before stock: better a description without stock than the other way round.
  const colorHex = await k.manualParts.rbColorHex(colorId);
  if (typed) await k.catalog.rememberPart(partNumber, partName, null, k.db, uid);
  else await k.catalog.rememberPart(partNumber, partName, categoryName);
  await k.catalog.rememberPartColor(partNumber, colorId, null, colorHex, imageUrl);
  await k.catalog.rememberPartColor(partNumber, colorId, colorName, null, null, null, k.db, uid);
  await k.inventory.manual.createRow('part', uid, [partNumber, colorId]);
  await k.inventory.bookDailyEntry('part', uid, [partNumber, colorId], acquisition);
  return { part_number: partNumber, action: 'added' };
}

/** Same pricing rule as when adding by hand; one bad row doesn't abort the rest. */
export async function importPartsCsv(k: PartsContext, uid: number, text: string) {
  const { records, cleaned, skipped } = csvRowsFromRequest(text);
  const results: PartImportResult[] = [];
  for (const row of cleaned) {
    const partNumber = String(
      // biome-ignore lint/plugin/german-names: CSV headers of earlier exports
      csvFirst(row, 'part_number', 'Teilenummer', 'part_num') || Object.values(row)[0] || '',
    ).trim();
    if (!partNumber) continue;
    const colorId = V0.colorId(row.color_id ?? row['Farb-ID']);
    try {
      results.push(await importPartRow(k, uid, row, await k.manualParts.partNumberFromBl(uid, partNumber), colorId));
    } catch (e) {
      results.push({ part_number: partNumber, action: 'error', error: publicError(e, 'parts-csv:row').error });
    }
  }
  const count = (action: string) => results.filter(r => r.action === action).length;
  return { added: count('added'), updated: count('updated'), errors: count('error'), records, results, skipped };
}
