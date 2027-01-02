/** Manual minifigs of an account, the twin of src/parts/manualParts.ts: adding, changing and the CSV
 * import share one price rule and one storage rule. */
import type { Viewer } from '../household';
import { publicError, speaking } from '../infra/error';
import { Degradations, attempt } from '../infra/result';
import { csvRowsFromRequest, csvFirst, type CsvRow } from '../contract/csvFormat';
import { DEFAULT_CURRENCY } from '../contract/currencies';
import { amountReader, csvSharedInput, unitPriceOf, type AmountReader } from '../contract/csvValues';
import { quantityRequest, stillAt, withVersionCheck, type CarriedField, type IfMatch } from '../inventory';
import { inventoryKey } from '../../db/txLock';
import type { Sources } from '../externalSources';
import * as V from '../contract/input';
import { NewManualMinifig } from '../contract/manualInput';
import { failDomain } from '../infra/errorTexts';
import { journalForRow, type ImportJournal, type ImportRun } from '../infra/importJournal';
import type { MinifigsContext } from './context';
import { readManualMinifigs } from './queries';

// Without a BrickLink minifig number the market price is estimated from part
// prices: the RB→BL mapping is reliable for parts, not for minifigs.

// Price and condition once for single entry and CSV import; the market price applies without a price.
async function manualMinifigPurchase(
  k: MinifigsContext,
  uid: number,
  {
    figNumber,
    blFigNumber = null,
    unitPrice = null,
    condition = null,
  }: { figNumber: string; blFigNumber?: string | null; unitPrice?: unknown; condition?: string | null },
) {
  // Same rule as for parts (src/finances/priceRule.ts), so a minifig without a
  // market price doesn't count differently than a part.
  const r = await k.finances.manualPurchasePrice(uid, { unitPrice, condition }, condition =>
    k.finances.figMarketPriceWithOrigin(figNumber, uid, blFigNumber || null, condition),
  );
  return {
    effectiveUnitPrice: r.unitPrice,
    effectivePurchasePrice: r.purchasePrice,
    acquisitionPrice: r.acquisitionPrice,
    effectiveCondition: r.condition,
    priceFromCondition: r.priceFromState,
    estimated: r.estimated,
  };
}

/** Twin of addManualPart — one implementation for webapp and app; the input is checked the same way
 * (NewManualMinifig in src/contract/minifigs.ts). */
export async function addManualMinifig(k: MinifigsContext, uid: number, body: NewManualMinifig) {
  // Without a given location, the account's default location applies.
  const location = await k.storageLocations.locationForNewEntry(uid, body.storage);
  const num = body.fig_number;
  const blNum = body.bl_fig_number ?? null;
  // A missing field skips its check in the schema: the defaults of the checks apply here.
  const quantity = body.quantity ?? 1;
  const condition = body.condition ?? null;
  const unit_price = body.unit_price ?? null;
  // Allows several acquisitions of the same minifig at different times.
  const acquiredAt = body.acquired_at?.trim() || null;
  // Only looked-up data goes into the catalog as verified.
  const input = { name: body.fig_name ?? null, image: body.image_url ?? null };
  const { fig_name, found } = await minifigDescription(k, uid, num, input);

  // A re-entered minifig gets another acquisition (price, date); the quantity follows from it when reading.
  const { acquisitionPrice, effectiveCondition, priceFromCondition, estimated } = await manualMinifigPurchase(k, uid, {
    figNumber: num,
    blFigNumber: blNum,
    unitPrice: unit_price,
    condition,
  });
  if (!(await findManualMinifig(k, uid, num))) {
    // The catalog first: if the request fails in between, a description without
    // a holding is invisible, a holding without a name is not.
    await k.catalogPieces.rememberMinifig(num, found?.fig_name, found?.image_url);
    await k.catalogPieces.rememberMinifig(num, input.name, input.image, null, k.db, uid);
    if (blNum) await k.bricklink.rememberOwnBlNumber(uid, 'fig', num, blNum);
  }
  // With the price actually used (market price or estimate), so acquisition history and P&L agree.
  const purchase = {
    quantity,
    price: acquisitionPrice,
    estimated,
    condition: effectiveCondition,
    createdAt: acquiredAt,
  };
  if (!(await bookMinifig(k, uid, num, purchase, { location }))) return { action: 'updated', fig_number: num };

  return { action: 'added', fig_number: num, fig_name, price_from_condition: priceFromCondition };
}

/** Row, purchase, storage location and import journal as one unit, decided under the inventory lock; the reason
 * stands at its twin bookPart() (src/parts/manualParts.ts).
 * @returns whether the minifig is new */
function bookMinifig(
  k: MinifigsContext,
  uid: number,
  figNumber: string,
  purchase: Parameters<MinifigsContext['inventory']['bookDailyEntry']>[3],
  o: { location?: string | null; journal?: ImportJournal | undefined } = {},
): Promise<boolean> {
  const key = [figNumber];
  return k.transact(
    async t => {
      const created = !(await t.manualMinifigs.lockedMinifigVersion(uid, figNumber));
      if (created) await t.inventory.manual.createRow('fig', uid, key);
      const booked = await t.inventory.bookDailyEntry('fig', uid, key, purchase);
      if (o.location) await t.storageLocations.setLocation('fig', [uid], key, o.location);
      if (o.journal && booked.id !== null)
        await o.journal(t.db, {
          owner: uid,
          item: { fig_number: figNumber },
          acquisitionId: booked.id,
          quantity: Math.max(1, Math.trunc(Number(purchase.quantity)) || 1),
          created,
        });
      return created;
    },
    { locks: [{ account: uid, key: inventoryKey('fig', key) }], repeatAtConflict: true },
  );
}

/** Without a name, first the own catalog, then the external service: minifigs_catalog
 * carries name and image, a lookup per minifig would be unnecessary. */
async function minifigDescription(
  k: MinifigsContext,
  uid: number,
  num: string,
  input: { name: string | null; image: string | null },
) {
  let fig_name = input.name;
  let image_url = input.image;
  let found: Awaited<ReturnType<Sources['getMinifigInfo']>> | null = null;
  if (fig_name) return { fig_name, found };

  const local = await k.catalogPieces.catalogMinifig(num, uid);
  if (local) {
    fig_name = local.name;
    image_url = image_url || local.image;
  }
  // `hasImage`, not `image_url`: a local path would fail the URL check but
  // still proves there's nothing left to fetch.
  if (!fig_name || !(image_url || local?.hasImage)) {
    // Without Rebrickable, the minifig is entered with whatever the catalog already knows.
    const fetch = await attempt('figs:get-minifig-info', k.externalSources.sources.getMinifigInfo(num));
    found = fetch.ok ? fetch.value : null;
    // `||`: what the catalog already knew stays.
    if (found) fig_name = fig_name || found.fig_name;
  }
  return { fig_name, found };
}

/** Twin of changeManualPart: lookups first, the writes in one transaction with the If-Match check.
 * @returns the quantity afterwards, if it was part of the request */
export function updateManualMinifig(
  k: MinifigsContext,
  uid: number,
  figNumber: string,
  body: Record<string, unknown>,
  ifMatch: IfMatch | null = null,
): Promise<{ quantity?: number; version: string; ignored?: CarriedField[]; degraded?: string[] }> {
  return guardedMinifigWrite(k, uid, figNumber, ifMatch, body, seen =>
    writeManualMinifig(k, uid, figNumber, body, seen),
  );
}

async function writeManualMinifig(
  k: MinifigsContext,
  uid: number,
  figNumber: string,
  sent: Record<string, unknown>,
  seen: string | null,
) {
  const existing = await k.manualMinifigs.minifigRowWithCondition(uid, figNumber);
  if (!existing) failDomain('not_found', 'minifig_not_manual');

  // If the market price for the new acquisition didn't arrive, `degraded` says so.
  const degradations = new Degradations();
  const key = [figNumber];
  const { edit: body, ignored } = await k.inventory.withoutCarriedFields('fig', uid, key, sent);
  const wish = quantityRequest(body);
  const cond = wish ? await k.settings.conditionForPrice(undefined, existing.condition, uid) : 'N';
  const price = wish
    ? await k.inventory.quantityMarketPrice(
        'fig',
        uid,
        key,
        wish,
        () => k.finances.currentMinifigMarketPrice(figNumber, uid, existing.bl_fig_number, cond),
        degradations,
      )
    : null;
  // Cleared means "no different number", not "never looked up".
  const newBlNum =
    body.bl_fig_number === undefined
      ? existing.bl_fig_number
      : body.bl_fig_number
        ? String(body.bl_fig_number).trim()
        : null;
  // Same rule as for parts (src/finances/priceRule.ts).
  const unit =
    body.unit_price === undefined
      ? null
      : await k.finances.purchasePriceFromInput(body.unit_price, body.condition, existing.condition, uid, c =>
          k.finances.currentMinifigMarketPrice(figNumber, uid, newBlNum, c),
        );
  const newCondition = body.condition != null ? V.conditionOf(body.condition) : null;

  const locks = [{ account: uid, key: inventoryKey('fig', key) }];
  return k.transact(
    async t => {
      stillAt(seen, await t.manualMinifigs.lockedMinifigVersion(uid, figNumber));
      const out: { quantity?: number } = {};
      if (wish) out.quantity = await t.inventory.adjustManualQuantity('fig', uid, key, wish, cond, price);
      if (body.bl_fig_number !== undefined) {
        await t.bricklink.rememberOwnBlNumber(uid, 'fig', figNumber, newBlNum || figNumber);
      }
      // Into the NEWEST acquisition, as with parts.
      if (unit) await t.inventory.setNewest('fig', 'price', unit.unitPrice, uid, key);
      if (newCondition) await t.inventory.setNewest('fig', 'condition', newCondition, uid, key);
      const after = await t.manualMinifigs.minifigRowWithCondition(uid, figNumber);
      return { ...out, version: after?.version ?? existing.version, ...ignored, ...degradations.detail() };
    },
    { locks, repeatAtConflict: true },
  );
}

/** If-Match of PUT and DELETE (src/inventory/editVersion.ts); the 409 carries the row as the list shows it.
 * [write] confirms the version in its transaction with minifigStillAt().
 * @param edit the body of a PUT, null for a DELETE */
export function guardedMinifigWrite<T>(
  k: MinifigsContext,
  owner: number,
  figNumber: string,
  ifMatch: IfMatch | null,
  edit: Record<string, unknown> | null,
  write: (seen: string | null) => Promise<T>,
): Promise<T> {
  const entry = {
    version: async () => (await k.manualMinifigs.minifigRowWithCondition(owner, figNumber))?.version,
    listRow: async () => {
      const [now] = await readManualMinifigs(k, [owner], ifMatch?.viewerId ?? owner, { figNumber });
      return now;
    },
  };
  return withVersionCheck(ifMatch, edit, entry, write);
}

/** For a write in another area's transaction: locks the row and confirms the version the check judged.
 * Locks without If-Match too: a second delete would otherwise copy the row into the trash once more. */
export async function minifigStillAt(k: MinifigsContext, owner: number, figNumber: string, seen: string | null) {
  if (!k.db.inTransaction()) throw new Error('minifigStillAt outside the writing transaction');
  stillAt(seen, await k.manualMinifigs.lockedMinifigVersion(owner, figNumber));
}

/** `uid` is the viewing scope (list). */
export async function minifigAcquisitionsInScope(k: MinifigsContext, uidChoice: Viewer | number[], figNumber: string) {
  const uid = await k.household.scopeFrom(uidChoice);
  return k.manualMinifigs.minifigAcquisitions(uid, figNumber);
}

function findManualMinifig(k: MinifigsContext, uid: number, figNumber: string): Promise<{ id: number } | undefined> {
  return k.manualMinifigs.manualMinifigRow(uid, figNumber);
}

type FigImportResult = { fig_number: string; action: string; fig_name?: string | null; error?: string };

/** Without Rebrickable, the minifig is entered without a name; the image job won't fetch it later. */
async function minifigInfo(k: MinifigsContext, figNumber: string, typedName: string | null) {
  if (typedName) return { figName: typedName, imageUrl: null };
  const fetch = await attempt('figs:import-info', k.externalSources.sources.getMinifigInfo(figNumber));
  const info = fetch.ok ? fetch.value : null;
  return { figName: info ? info.fig_name : null, imageUrl: info ? info.image_url : null };
}

async function importMinifigRow(
  k: MinifigsContext,
  uid: number,
  row: CsvRow,
  figNumber: string,
  price: AmountReader,
  journal?: ImportJournal,
): Promise<FigImportResult> {
  const fig = V.parsedInput(NewManualMinifig, {
    fig_number: figNumber,
    bl_fig_number: csvFirst(row, 'bl_fig_number', 'BrickLink-Nr'),
    fig_name: csvFirst(row, 'fig_name', 'Name'),
    ...csvSharedInput(row, price, k.clock.date()),
  });
  const blFigNumber = fig.bl_fig_number ?? null;
  const qty = fig.quantity ?? 1;
  const unitPrice = fig.unit_price ?? null;
  const rawCondition = fig.condition ?? null;
  const acquiredAt = fig.acquired_at ?? null;
  const typed = fig.fig_name ?? null;
  const { figName, imageUrl } = await minifigInfo(k, figNumber, typed);
  const { acquisitionPrice, effectiveCondition, estimated } = await manualMinifigPurchase(k, uid, {
    figNumber,
    blFigNumber,
    unitPrice,
    condition: rawCondition,
  });
  const acquisition = {
    quantity: qty,
    price: acquisitionPrice,
    estimated: estimated,
    condition: effectiveCondition || 'N',
    createdAt: acquiredAt || k.clock.date().toISOString().slice(0, 10),
  };
  // A name from the file is an input of this account (catalogMaintenance.ts).
  if (!(await findManualMinifig(k, uid, figNumber))) {
    await k.catalogPieces.rememberMinifig(figNumber, figName, imageUrl, null, k.db, typed ? uid : null);
    if (blFigNumber) await k.bricklink.rememberOwnBlNumber(uid, 'fig', figNumber, blFigNumber);
  }
  const created = await bookMinifig(k, uid, figNumber, acquisition, { journal });
  return created
    ? { fig_number: figNumber, action: 'added', fig_name: figName }
    : { fig_number: figNumber, action: 'updated' };
}

/** Same pricing rule as adding by hand, estimate from parts included. */
export async function importMinifigsCsv(k: MinifigsContext, uid: number, text: string, run?: ImportRun) {
  const { records, cleaned, skipped, hint, checkLength } = await csvRowsFromRequest(text, 'minifigs');
  const language = await k.settings.accountLanguage(uid);
  const reader = speaking(language);
  const currency = String(await k.settings.userValue(uid, 'currency', DEFAULT_CURRENCY));
  const price = amountReader(cleaned.map(unitPriceOf), { currency });
  const results: FigImportResult[] = [];
  for (const [i, row] of cleaned.entries()) {
    run?.checkpoint();
    const figNumber = String(csvFirst(row, 'fig_number', 'Nummer', 'fig_num') || Object.values(row)[0] || '').trim();
    if (!figNumber) continue;
    const written = run?.written.get(i);
    if (written !== undefined) {
      results.push({ fig_number: figNumber, action: written ? 'added' : 'updated' });
      continue;
    }
    try {
      checkLength(row);
      results.push(await importMinifigRow(k, uid, row, figNumber, price, journalForRow(run, i)));
    } catch (e) {
      results.push({ fig_number: figNumber, action: 'error', error: publicError(e, 'figs-csv:row', reader).error });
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
