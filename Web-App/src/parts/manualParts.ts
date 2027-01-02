/** Manual parts of an account. Adding, changing and the CSV import share one price rule and one
 * storage rule, so the web app, the app and an import book the same way. */
import type { Viewer } from '../household';
import { publicError, speaking } from '../infra/error';
import { Degradations, attempt } from '../infra/result';
import { csvRowsFromRequest, csvFirst, csvAny, type CsvRow } from '../contract/csvFormat';
import { DEFAULT_CURRENCY } from '../contract/currencies';
import { amountReader, csvColor, csvSharedInput, unitPriceOf, type AmountReader } from '../contract/csvValues';
import { quantityRequest, stillAt, withVersionCheck, type CarriedField, type IfMatch } from '../inventory';
import { inventoryKey } from '../../db/txLock';
import { NO_COLOR } from '../catalog';
import type { Sources } from '../externalSources';
import * as V0 from '../contract/input';
import { NewManualPart } from '../contract/manualInput';
import { failDomain } from '../infra/errorTexts';
import { journalForRow, type ImportJournal, type ImportRun } from '../infra/importJournal';
import type { PartsContext } from './context';
import { manualPartRow } from './queries';

// One calculation for adding, editing and CSV import; without a value, price/unit stays empty.
/** @internal only tests read it */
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

/** One path for the webapp and the app, so purchase price and storage are handled the same everywhere.
 * The input is already checked (NewManualPart in src/contract/parts.ts): by the route, or by the import
 * with parsedInput(). */
export async function addManualPart(k: PartsContext, uid: number, body: NewManualPart) {
  // Without a given location, the account's default location applies (src/inventory/storage/storageLocation.ts).
  const location = await k.storageLocations.locationForNewEntry(uid, body.storage);
  const part_number = await k.manualParts.partNumberFromBl(uid, body.part_number);
  // A missing field skips its check in the schema: the defaults of the checks apply here.
  const color_id = body.color_id ?? NO_COLOR;
  const color_name = body.color_name ?? null;
  const color_hex = body.color_hex ?? null;
  const quantity = body.quantity ?? 1;
  const condition = body.condition ?? null;
  const unit_price = body.unit_price ?? null;
  // Allows several acquisitions of the same part at different times.
  const acquiredAt = body.acquired_at?.trim() || null;
  const input = { name: body.part_name ?? null, category: body.category_name ?? null, image: body.image_url ?? null };
  const { part_name, found } = await partDescription(k, uid, part_number, color_id, input);

  // Only existence counts: the quantity adds up via a second acquisition.
  if (await manualPartExists(k, uid, part_number, color_id)) {
    const again = await additionalAcquisition(k, uid, part_number, color_id, {
      condition,
      unit_price,
      quantity,
      acquiredAt,
    });
    const created = await bookPart(k, uid, part_number, color_id, again, { location });
    return { action: created ? 'added' : 'updated', part_number };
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
  await k.catalogPieces.rememberPart(part_number, found?.part_name, found?.category_name);
  await k.catalogPieces.rememberPart(part_number, input.name, input.category, k.db, uid);
  await k.catalogPieces.rememberPartColor(part_number, color_id, null, rbColorCode, found?.image_url);
  await k.catalogPieces.rememberPartColor(part_number, color_id, color_name, color_hex, input.image, null, k.db, uid);

  const purchase = {
    quantity,
    price: acquisitionPrice,
    estimated,
    condition: effectiveCondition,
    createdAt: acquiredAt,
  };
  if (!(await bookPart(k, uid, part_number, color_id, purchase, { location })))
    return { action: 'updated', part_number };

  // `price_from_condition`: the carried-over market price comes from the OTHER
  // condition — carried over, but flagged.
  return { action: 'added', part_number, part_name, price_from_condition: priceFromState };
}

/**
 * Row, purchase, storage location and import journal as one unit: a part without its purchase would count as
 * none, and a repeated request could not tell whether it had been booked. Whether the part exists is decided
 * under the inventory lock, because a delete may have taken it since the lookups.
 * @returns whether the part is new
 */
function bookPart(
  k: PartsContext,
  uid: number,
  partNumber: string,
  colorId: number,
  purchase: Parameters<PartsContext['inventory']['bookDailyEntry']>[3],
  o: { location?: string | null; journal?: ImportJournal | undefined } = {},
): Promise<boolean> {
  const key = [partNumber, colorId];
  return k.transact(
    async t => {
      const created = !(await t.manualParts.lockedPartVersion(uid, partNumber, colorId));
      if (created) await t.inventory.manual.createRow('part', uid, key);
      const booked = await t.inventory.bookDailyEntry('part', uid, key, purchase);
      if (o.location) await t.storageLocations.setLocation('part', [uid], key, o.location);
      if (o.journal && booked.id !== null)
        await o.journal(t.db, {
          owner: uid,
          item: { part_number: partNumber, color_id: colorId },
          acquisitionId: booked.id,
          quantity: Math.max(1, Math.trunc(Number(purchase.quantity)) || 1),
          created,
        });
      return created;
    },
    { locks: [{ account: uid, key: inventoryKey('part', key) }], repeatAtConflict: true },
  );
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
  const local = await k.catalogPieces.catalogPart(part_number, hasColor ? color_id : null, uid);
  if (local) {
    part_name = local.name;
    image_url = image_url || local.image;
  }

  // `hasImage` instead of `image_url`: a local path would fail the URL check, but
  // still proves the fetch has nothing more to get.
  if (!part_name || !(image_url || local?.hasImage)) {
    // Without Rebrickable, the part gets logged with whatever the catalog already knows.
    const fetch = await attempt(
      'parts:lookupPart',
      k.externalSources.sources.lookupPart(part_number, hasColor ? color_id : null),
    );
    found = fetch.ok ? fetch.value : null;
    // `||`: what the catalog already knew stays as-is.
    if (found) part_name = part_name || found.part_name;
  }
  return { part_name, found };
}

/** The purchase that an already-logged part gets; without a condition, the stock's. */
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
  return {
    quantity: e.quantity,
    price: (rePrice ?? 0) > 0 ? rePrice : null,
    condition: reCond,
    createdAt: e.acquiredAt,
    estimated: reEntered === null,
  };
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
): Promise<{ quantity?: number; version: string; ignored?: CarriedField[]; degraded?: string[] }> {
  return guardedPartWrite(k, uid, partNumber, colorId, ifMatch, body, seen =>
    writeManualPart(k, uid, partNumber, colorId, body, seen),
  );
}

async function writeManualPart(
  k: PartsContext,
  uid: number,
  partNumber: string,
  colorId: number,
  sent: Record<string, unknown>,
  seen: string | null,
) {
  const existing = await k.manualParts.manualPartWithCondition(uid, partNumber, colorId);
  if (!existing) failDomain('not_found', 'part_not_manual');

  // If the market price for the new acquisition didn't arrive, `degraded` says so.
  const degradations = new Degradations();
  const key = [partNumber, colorId];
  const { edit: body, ignored } = await k.inventory.withoutCarriedFields('part', uid, key, sent);
  const wish = quantityRequest(body);
  const cond = wish ? await k.settings.conditionForPrice(undefined, existing.condition, uid) : 'N';
  const price = wish
    ? await k.inventory.quantityMarketPrice(
        'part',
        uid,
        key,
        wish,
        () => k.finances.currentPartMarketPrice(partNumber, colorId, uid, cond),
        degradations,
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
      if (unit) await t.inventory.setNewest('part', 'price', unit.unitPrice, uid, key);
      if (newCondition) await t.inventory.setNewest('part', 'condition', newCondition, uid, key);
      const after = await t.manualParts.manualPartWithCondition(uid, partNumber, colorId);
      return { ...out, version: after?.version ?? existing.version, ...ignored, ...degradations.detail() };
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
    listRow: () => manualPartRow(k, owner, ifMatch?.viewerId ?? owner, { partNumber, colorId }),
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
  const fetch = await attempt(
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

// German headers come from exports before the English CSV names.
// compat: import-old-export-names
async function importPartRow(
  k: PartsContext,
  uid: number,
  row: CsvRow,
  partNumber: string,
  price: AmountReader,
  journal?: ImportJournal,
): Promise<PartImportResult> {
  const part = V0.parsedInput(NewManualPart, {
    part_number: partNumber,
    color_id: csvColor(csvAny(row, 'color_id', 'Farb-ID')),
    // German on purpose: CSV headers of earlier exports (compat: import-old-export-names)
    color_name: csvFirst(row, 'color_name', 'Farbe'),
    part_name: csvFirst(row, 'part_name', 'Name'),
    ...csvSharedInput(row, price, k.clock.date()),
  });
  const colorId = part.color_id ?? NO_COLOR;
  const colorName = part.color_name ?? null;
  const qty = part.quantity ?? 1;
  const unitPrice = part.unit_price ?? null;
  const rawCondition = part.condition ?? null;
  const acquiredAt = part.acquired_at ?? null;
  const typed = part.part_name ?? null;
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
  if (!(await manualPartExists(k, uid, partNumber, colorId))) {
    // Catalog before stock: better a description without stock than the other way round.
    const colorHex = await k.manualParts.rbColorHex(colorId);
    if (typed) await k.catalogPieces.rememberPart(partNumber, partName, null, k.db, uid);
    else await k.catalogPieces.rememberPart(partNumber, partName, categoryName);
    await k.catalogPieces.rememberPartColor(partNumber, colorId, null, colorHex, imageUrl);
    await k.catalogPieces.rememberPartColor(partNumber, colorId, colorName, null, null, null, k.db, uid);
  }
  const created = await bookPart(k, uid, partNumber, colorId, acquisition, { journal });
  return { part_number: partNumber, action: created ? 'added' : 'updated' };
}

/** Same pricing rule as when adding by hand; one bad row doesn't abort the rest. */
export async function importPartsCsv(k: PartsContext, uid: number, text: string, run?: ImportRun) {
  const { records, cleaned, skipped, hint, checkLength } = await csvRowsFromRequest(text, 'parts');
  const language = await k.settings.accountLanguage(uid);
  const reader = speaking(language);
  const currency = String(await k.settings.userValue(uid, 'currency', DEFAULT_CURRENCY));
  const price = amountReader(cleaned.map(unitPriceOf), { currency });
  const results: PartImportResult[] = [];
  for (const [i, row] of cleaned.entries()) {
    run?.checkpoint();
    const partNumber = String(
      // German on purpose: CSV headers of earlier exports
      csvFirst(row, 'part_number', 'Teilenummer', 'part_num') || Object.values(row)[0] || '',
    ).trim();
    if (!partNumber) continue;
    const written = run?.written.get(i);
    if (written !== undefined) {
      results.push({ part_number: partNumber, action: written ? 'added' : 'updated' });
      continue;
    }
    try {
      checkLength(row);
      const number = await k.manualParts.partNumberFromBl(uid, partNumber);
      results.push(await importPartRow(k, uid, row, number, price, journalForRow(run, i)));
    } catch (e) {
      results.push({ part_number: partNumber, action: 'error', error: publicError(e, 'parts-csv:row', reader).error });
    }
  }
  const count = (action: string) => results.filter(r => r.action === action).length;
  return {
    added: count('added'),
    updated: count('updated'),
    errors: count('error'),
    records,
    results,
    skipped,
    hint: hint(language),
  };
}
