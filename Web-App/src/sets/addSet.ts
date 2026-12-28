/** Capturing sets: web, app, CSV, wanted XML and wishlist under the same rules. Whatever needs the
 * network (catalog, image, market price) does not hold up the request; it runs as a job. */
import { rebrickableSetImage } from '../images';
import { normalizeSetNumber, possibleSetNumber } from '../contract/setNumber';
import { failDomain } from '../infra/errorTexts';
import * as repo from './repository/sets';
import { journalBooking } from './repository/importJournal';
import { attempt, valueOr } from '../infra/result';
import { aliasTarget } from './setNumbers';
import { boundedMissing, missingFromText } from './missing';
import type { SetsContext } from './context';

/** An acquisition: one row in set_acquisitions, the only place for purchase price and condition. */
export interface Acquisition {
  account: number;
  setNumber: string;
  quantity: number;
  purchasePrice?: number | null;
  condition?: string | null;
  /** Only with a purchase price: an estimated price without an amount would say nothing. */
  estimated?: boolean;
  currency?: string | null;
  recordedAt?: string | null;
}

/** Call in a transaction with its context (`t`). A booking of an import run is journalled, so that the
 * run can be taken back (undoSetCsvImport). */
export async function bookEntry(k: SetsContext, e: Acquisition, importRun?: { run: string; setCreated: boolean }) {
  const pp =
    e.purchasePrice !== null && e.purchasePrice !== undefined && !Number.isNaN(e.purchasePrice)
      ? e.purchasePrice
      : null;
  const cond = e.condition === 'N' || e.condition === 'U' ? e.condition : 'N';
  const booked = await k.inventory.bookDailyEntry('set', e.account, [e.setNumber], {
    quantity: e.quantity,
    price: pp,
    condition: cond,
    estimated: !!e.estimated,
    currency: e.currency ?? null,
    createdAt: e.recordedAt ?? null,
  });
  if (importRun && booked.id !== null)
    await journalBooking(k.db, e.account, importRun.run, {
      setNumber: e.setNumber,
      acquisitionId: booked.id,
      quantity: Math.max(1, e.quantity),
      setCreated: importRun.setCreated,
    });
}

export interface ExistingSet {
  set_number: string;
  owner_user_id: number;
  /** Otherwise it belongs to another account in the household. */
  is_self: boolean;
}

/** In the SCOPE, not only in the own account: web app and app should treat the same
 * input the same way. No catch: null would otherwise mean "not there". */
export async function findSetInScope(k: SetsContext, viewerId: number, setNumber: string): Promise<ExistingSet | null> {
  const sn = normalizeSetNumber(setNumber);
  const row = await repo.setInScope(k.db, await k.household.scopeIds(viewerId), sn, viewerId);
  if (!row) return null;
  return { set_number: row.set_number, owner_user_id: row.user_id, is_self: row.user_id === viewerId };
}

/** For "does this already exist?": without a hit the number as it would be created. */
export async function setPresent(k: SetsContext, viewerId: number, setNumber: string) {
  const hits = await findSetInScope(k, viewerId, setNumber);
  return { exists: !!hits, ...(hits ?? { set_number: normalizeSetNumber(setNumber) }) };
}

/** neu: created; zweit: an existing set topped up; csv: from the CSV import. The values stand in the
 * payload of waiting jobs, so they keep their words (docs/adr/0004). */
export type ReworkKind = 'zweit' | 'neu' | 'csv';

/** A number is typed, not a sentence: the lenient normalization (for CSV) would turn text into a set. */
const TYPED_NUMBER = /^[A-Za-z0-9]{1,20}(-\d{1,3})?$/;

export interface NewSet {
  requester: number;
  /** The request's wish; writeTarget() checks the direction in the household. */
  requestedOwner?: unknown;
  setNumber: string;
  quantity?: number;
  purchasePrice?: number | null;
  condition?: string | null;
  storage?: string | null;
  recordedAt?: string | null;
  currency?: string | null;
  /** Typed input: only a number, not a sentence. */
  strict?: boolean;
  /** Until the job starts; the stream completes by itself and only needs it as a fallback. */
  supplementAfterSeconds?: number;
  /** An import books an account's file and tops up; typed means "in scope" exists. */
  ifPresent?: 'report' | 'top_up';
  /** The CSV import only asks Brickset in the follow-up work ('csv'). */
  rework?: ReworkKind;
  /** The CSV import run that books: its bookings can be taken back. */
  importRun?: string;
  /** An export's list of missing parts: only for a set this creates, a set already there keeps its own. */
  missing?: string;
}

export type AddSetResult =
  | ({ action: 'exists' } & ExistingSet)
  | { action: 'updated'; set_number: string; owner: number }
  | {
      action: 'added';
      set_number: string;
      name: string;
      catalog_pending: boolean;
      supplement: 'pending';
      owner: number;
    };

/** THE one way to capture, without network and under the lock per set number: otherwise two
 * requests (even from two accounts in the household) would create the set twice. The job fetches the catalog. */
export async function acquireSet(k: SetsContext, e: NewSet): Promise<AddSetResult> {
  const raw = String(e.setNumber ?? '').trim();
  if (!raw) failDomain('invalid', 'set_number_required');
  if (e.strict && !TYPED_NUMBER.test(raw)) failDomain('invalid', 'set_number_invalid');
  const typed = normalizeSetNumber(raw);
  if (!possibleSetNumber(typed)) failDomain('invalid', 'set_number_invalid');
  // A number that was renumbered to Rebrickable's (src/sets/renumber.ts) captures the set it became.
  const sn = (await aliasTarget(k, typed)) ?? typed;
  const owner = await k.household.writeTarget(e.requester, e.requestedOwner);
  const condition = await k.settings.conditionForPrice(e.condition ?? null, null, owner);
  const location = await k.storageLocations.locationForNewEntry(owner, e.storage ?? null);
  const purchasePrice = e.purchasePrice ?? null;
  const acquisition = {
    account: owner,
    setNumber: sn,
    quantity: e.quantity ?? 1,
    purchasePrice,
    condition,
    currency: purchasePrice === null ? null : (e.currency ?? null),
    recordedAt: e.recordedAt ?? null,
  };

  return k.transact(async t => {
    await repo.lockSetForAdd(t.db, sn, owner);
    const step: AddSetStep = { t, e, sn, owner, acquisition, location };
    if (e.ifPresent === 'top_up' && (await repo.setRowOfAccount(t.db, owner, sn))) return topUp(step);
    if (e.ifPresent !== 'top_up') {
      const present = await findSetInScope(t, e.requester, sn);
      if (present) return { action: 'exists' as const, ...present };
    }
    return createSet(step);
  });
}

type AddSetStep = {
  t: Parameters<Parameters<SetsContext['transact']>[0]>[0];
  e: NewSet;
  sn: string;
  owner: number;
  acquisition: Acquisition;
  location: Awaited<ReturnType<SetsContext['storageLocations']['locationForNewEntry']>>;
};

/** In the same transaction: a created set without a job would stay without a catalog forever. */
const followUp = ({ t, e, sn, owner }: AddSetStep, kind: ReworkKind) =>
  t.jobQueue.enqueueOwn(
    'rework',
    { set_number: sn, user_id: owner, kind: e.rework ?? kind },
    {
      userId: owner,
      key: `rework:${owner}:${sn}`,
      maxAttempts: 5,
      afterSeconds: e.supplementAfterSeconds ?? 0,
    },
  );

const journal = ({ e }: AddSetStep, setCreated: boolean) =>
  e.importRun ? { run: e.importRun, setCreated } : undefined;

async function topUp(c: AddSetStep): Promise<AddSetResult> {
  const { t, e, sn, owner, acquisition, location } = c;
  await bookEntry(t, acquisition, journal(c, false));
  // Only a named place: the account's default would otherwise move an already sorted set.
  if (location && e.storage) await t.storageLocations.setLocation('set', [owner], [sn], location);
  await followUp(c, 'zweit');
  return { action: 'updated' as const, set_number: sn, owner };
}

async function createSet(c: AddSetStep): Promise<AddSetResult> {
  const { t, e, sn, owner, acquisition, location } = c;
  const catalog = await t.catalog.rememberCatalogPlaceholder(sn, rebrickableSetImage(sn));
  await t.inventory.createSet(owner, sn);
  if (e.missing)
    await t.inventory.missingParts.replaceMissing(owner, sn, await boundedMissing(t, sn, missingFromText(e.missing)));
  await bookEntry(t, acquisition, journal(c, true));
  if (location) await t.storageLocations.setLocation('set', [owner], [sn], location);
  await followUp(c, 'neu');
  return {
    action: 'added' as const,
    set_number: sn,
    name: catalog?.name ?? `Set ${sn}`,
    catalog_pending: !catalog || catalog.placeholder,
    supplement: 'pending' as const,
    owner,
  };
}

export type Progress = (n: { step: string; set: string }) => void;

/** Rebrickable, then Brickset for gaps, then the image. `disrupted`: Rebrickable
 * did not answer (unlike "does not know the number"). */
async function fetchCatalog(k: SetsContext, sn: string, withBrickset: boolean, sendProgress: Progress | null) {
  let name: string | null = null,
    year: number | null = null,
    theme: string | null = null,
    pieces: number | null = null,
    minifigs: number | null = null,
    imageUrl: string | null = null,
    themeId: number | null = null;
  const rbResult = await attempt('set-service:setAngaben', k.catalog.setInfo(sn));
  const rb = valueOr(rbResult, null);
  if (rb) {
    name = rb.name;
    year = rb.year;
    theme = rb.theme;
    pieces = rb.pieces;
    imageUrl = rb.image_url;
    themeId = ('theme_id' in rb ? rb.theme_id : null) ?? null;
  }
  if (withBrickset) {
    const bs = valueOr(
      await attempt('set-create:brickset-info', k.externalSources.sources.brickset.setDetails(sn)),
      null,
    );
    if (bs) {
      name ??= bs.name;
      year ??= bs.year;
      theme ??= bs.theme;
      pieces ??= bs.pieces;
      minifigs ??= bs.minifigs;
      // Rebrickable answered without an image (promotional sets): Brickset's beats a CDN guess.
      // While Rebrickable is disrupted the guess stays, so a recovered Rebrickable still wins.
      if (rbResult.ok) imageUrl ??= bs.image_url;
    }
  }
  imageUrl ??= rebrickableSetImage(sn);
  if (sendProgress) sendProgress({ step: 'image', set: sn });
  const deadline = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Image timeout')), 15000).unref());
  const image = await attempt('set-create:load-image', Promise.race([k.images.loadSetImage(imageUrl, sn), deadline]));
  const local = valueOr(image, null);
  if (local) void attempt('set-create:preview', k.images.createPreview(local));
  // No catch: the catalog is the only place with name, year and image.
  await k.catalog.rememberSetCatalog(sn, name, year, theme || null, pieces, minifigs, imageUrl, local, themeId);
  return { name, disrupted: !rbResult.ok, image: !!local };
}

/** What acquireSet() left open; idempotent, so that stream and job do not
 * disturb each other. Throws as long as Rebrickable is disrupted: the job tries again later. */
export async function enrichSet(
  k: SetsContext,
  sn: string,
  account: number,
  sendProgress: Progress | null = null,
  withBrickset = true,
): Promise<{ name: string | null }> {
  const state = await k.catalog.catalogStatus(sn);
  let name = state && !state.placeholder ? state.name : null;
  let catalogFailure: unknown = null;
  if (!state || state.placeholder || !state.image_local) {
    try {
      const known = await fetchCatalog(k, sn, withBrickset, sendProgress);
      if (known.disrupted && !known.name) throw new Error(`catalog unreachable for ${sn}`);
      name = known.name ?? name;
    } catch (e) {
      catalogFailure = e;
    }
  }
  // The price does not need the catalog: a known market price must not wait for
  // Rebrickable or the image, or the set stays "Kaufpreis unbekannt" while offline.
  await fillEstimatedPrices(k, sn, account);
  if (catalogFailure) throw catalogFailure;
  return { name };
}

async function fillEstimatedPrices(k: SetsContext, sn: string, account: number) {
  for (const row of await repo.entriesWithoutPriceForSet(k.db, account, sn)) {
    const price = await k.finances.currentMarketPrice(sn, account, row.condition || null);
    if (price) await k.inventory.setEstimatedPrice('set', row.id, price);
  }
}
