/** Set for a barcode: remembered answers, own catalog, Rebrickable, Brickset and EAN sources. */
import type { z } from 'zod';
import { isGuess, setNumberCandidates } from '../catalog';
import { preloadImageLocals, resolveImageLocal } from '../images';
import { RbSet, RbSetMinifig, rbPage } from '../externalSources';
import { withVersion, normalizeSetNumber } from '../contract/setNumber';
import * as repo from './repository/setDetail';
import * as numbersRepo from './repository/setNumbers';
import { attempts, valueOr } from '../infra/result';
import { reportError } from '../infra/error';
import { failDomain } from '../infra/errorTexts';
import { aliasTarget, rebrickableNumber, rememberResolution, type BricksetIdentity } from './setNumbers';
import type { SetsContext } from './context';

type RbSetRow = z.output<typeof RbSet>;

export interface BarcodeHits {
  uncertain: boolean;
  set_number: string;
  name: string | null;
  year: number | null;
  pieces: number | null;
  theme: string | null;
  minifigs: number | null;
  image_url: string | null;
  image_local: string | null;
  source: string;
}

/** Into the catalog like every fetch; the hit applies even if storing fails. */
async function rememberFound(
  sk: SetsContext,
  setNumber: string,
  rbData: NonNullable<Awaited<ReturnType<typeof rebrickableFill>>['rbData']>,
  minifigs: number | null,
): Promise<void> {
  await attempts(
    'sets:katalog schreiben',
    sk.catalog.rememberSetCatalog(
      setNumber,
      rbData.name ?? null,
      rbData.year ?? null,
      null,
      rbData.num_parts ?? null,
      minifigs,
      rbData.set_img_url ?? null,
      null,
      Number(rbData.theme_id) || null,
    ),
  );
}

/** The own catalog answers alone when it holds the set; Rebrickable only fills what it lacks,
 * every call there waits in the shared throttle. `rb`: the detail the lookup already fetched.
 * Every answer says how it came about (src/catalog/barcodeSource.ts). */
async function barcodeResult(
  sk: SetsContext,
  setNumber: string,
  name: string | null,
  source: string,
  o: { fallbackImage?: string | null; rb?: RbSetRow | null } = {},
): Promise<BarcodeHits> {
  // No catch: a disrupted database is not "not in the catalog".
  const local = await repo.setCatalog(sk.db, setNumber);
  const complete = !!local && !local.placeholder && local.year !== null;
  const { rbData, figures } = complete
    ? { rbData: null, figures: null }
    : await rebrickableFill(sk, setNumber, o.rb, local?.minifigs == null);

  const minifigs = local?.minifigs ?? figures;
  const image_url = rbData?.set_img_url || local?.image_url || o.fallbackImage || null;
  if (local?.image_local) await preloadImageLocals([local.image_local]);
  const image_local = (local?.image_local ? resolveImageLocal(local.image_local) : null) ?? null;
  const uncertain = isGuess(source);

  if (local) {
    return {
      uncertain,
      set_number: setNumber,
      name: local.name || rbData?.name || name,
      year: local.year || rbData?.year || null,
      pieces: local.pieces || rbData?.num_parts || null,
      theme: local.theme,
      minifigs,
      image_local,
      image_url,
      source,
    };
  }
  if (rbData?.set_num) {
    await rememberFound(sk, setNumber, rbData, minifigs);
    return {
      uncertain,
      set_number: setNumber,
      name: rbData.name || name,
      year: rbData.year ?? null,
      pieces: rbData.num_parts ?? null,
      theme: null,
      minifigs,
      image_url,
      image_local,
      source,
    };
  }
  const noCatalog = { year: null, pieces: null, theme: null, image_local };
  return { uncertain, set_number: setNumber, name, minifigs, image_url, source, ...noCatalog };
}

async function rebrickableFill(sk: SetsContext, setNumber: string, known: RbSetRow | null | undefined, count: boolean) {
  const sources = sk.externalSources.sources;
  const path = `/lego/sets/${encodeURIComponent(setNumber)}/`;
  const rbData = known?.set_num === setNumber ? known : await sources.rebrickableJson(path, RbSet);
  const page =
    rbData && count ? await sources.rebrickableJson(`${path}minifigs/?page_size=1`, rbPage(RbSetMinifig)) : null;
  return { rbData, figures: page?.count ?? null };
}

async function inCatalog(
  sk: SetsContext,
  ...numbers: string[]
): Promise<{ set_number: string; name: string | null } | undefined> {
  return repo.firstCatalogHits(sk.db, numbers);
}

/** A scan waits at most BARCODE_BUDGET_MS for the sources: a 429 anywhere pauses Rebrickable for
 * every caller (rateLimiter.ts), and the app would stand still meanwhile. The lookup goes on and
 * remembers its answer for the next scan; a scan of the same code meanwhile joins it. */
export async function findSetByBarcode(sk: SetsContext, rawBarcode: string): Promise<BarcodeHits | null> {
  const barcode = rawBarcode.trim();
  const running = sk.compartments.slot('barcode:running', () => new Map<string, Promise<BarcodeHits | null>>());
  let lookup = running.get(barcode);
  if (!lookup) {
    lookup = resolveBarcode(sk, barcode).finally(() => running.delete(barcode));
    running.set(barcode, lookup);
  }
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'late'>(r => {
    timer = setTimeout(() => r('late'), sk.config.barcodeBudgetMs);
  });
  try {
    const hit = await Promise.race([lookup, late]);
    if (hit !== 'late') return hit;
    lookup.catch(e => reportError(`sets:barcode ${barcode}`, e));
    return failDomain('upstream_timeout', 'barcode_sources_slow', { barcode });
  } finally {
    clearTimeout(timer);
  }
}

/** EANs as 13 digits (a UPC-A is an EAN with a leading 0), item numbers as they are. */
function barcodeKey(barcode: string): string | null {
  if (/^\d{12,13}$/.test(barcode)) return barcode.padStart(13, '0');
  return /^\d{5,8}$/.test(barcode) ? barcode : null;
}

/** Order: own catalog, remembered answer, then the sources — the cheapest first. */
async function resolveBarcode(sk: SetsContext, barcode: string): Promise<BarcodeHits | null> {
  const direct = await repo.catalogCacheAfterNumber(sk.db, withVersion(barcode));
  if (direct) return barcodeResult(sk, direct.set_number, direct.name, 'catalog_cache');
  const renumbered = await aliasTarget(sk, barcode);
  if (renumbered) return barcodeResult(sk, renumbered, null, 'catalog_cache');
  const key = barcodeKey(barcode);
  if (!key) return null;
  const known = await numbersRepo.rememberedBarcode(sk.db, key);
  if (known) {
    const target = (await aliasTarget(sk, known.set_number)) ?? known.set_number;
    return barcodeResult(sk, target, null, known.source);
  }
  const hit = /^\d{5,8}$/.test(barcode) ? await fromItemNumber(sk, barcode) : await fromEan(sk, barcode);
  // A guess is not kept: the human confirms it, and a later scan may find the checked answer.
  if (hit && !isGuess(hit.source))
    await attempts('sets:remember-barcode', numbersRepo.rememberBarcode(sk.db, key, hit.set_number, hit.source));
  return hit;
}

async function fromEan(sk: SetsContext, barcode: string): Promise<BarcodeHits | null> {
  const ean13 = barcode.length === 12 ? '0' + barcode : barcode;
  // Brickset is not behind Rebrickable's throttle: asked at once, its answer waits for Rebrickable's.
  const bricksetEan = attempts('sets:brickset-ean', sk.externalSources.sources.getSetByEan(ean13));
  const rb = await rebrickableEan(sk, ean13, barcode);
  if (rb) return rb;
  const bsEan = valueOr(await bricksetEan, null);
  if (bsEan) {
    const r = await fromBrickset(sk, bsEan, 'brickset-ean');
    return { ...r, year: r.year || bsEan.year, theme: r.theme || bsEan.theme, pieces: r.pieces || bsEan.pieces };
  }
  return fromProductTitle(sk, ean13);
}

/** An exact EAN in the external ids wins; otherwise a plausible search hit (recent, with parts). */
async function rebrickableEan(sk: SetsContext, ean13: string, barcode: string): Promise<BarcodeHits | null> {
  const rb = await sk.externalSources.sources.rebrickableJson(
    `/lego/sets/?search=${encodeURIComponent(ean13)}&page_size=5`,
    rbPage(RbSet),
  );
  for (const set of rb?.results || []) {
    const detail = await sk.externalSources.sources.rebrickableJson(
      `/lego/sets/${encodeURIComponent(set.set_num)}/`,
      RbSet,
    );
    const extIds = Object.values(detail?.external_ids || {})
      .flat()
      .map(String);
    if (extIds.includes(ean13) || extIds.includes(barcode))
      return barcodeResult(sk, set.set_num, set.name ?? null, 'rebrickable-ean', { rb: detail });
  }
  const plausible = rb?.results.find(s => (s.year ?? 0) > 2010 && (s.num_parts ?? 0) > 0);
  return plausible
    ? barcodeResult(sk, plausible.set_num, plausible.name ?? null, 'rebrickable-search', { rb: plausible })
    : null;
}

/** The title is retailer text: first the candidates the catalog knows; otherwise the first stays as a
 * marked guess. */
async function fromProductTitle(sk: SetsContext, ean13: string): Promise<BarcodeHits | null> {
  const title = await sk.externalSources.sources.productTitle(ean13);
  if (!title) return null;
  const candidates = setNumberCandidates(title, sk.clock.date().getFullYear());
  for (const k of candidates) {
    const known = await inCatalog(sk, k, normalizeSetNumber(k));
    if (known) return barcodeResult(sk, known.set_number, title, 'upcitemdb');
  }
  return candidates[0] ? barcodeResult(sk, normalizeSetNumber(candidates[0]), title, 'upcitemdb') : null;
}

async function fromItemNumber(sk: SetsContext, barcode: string): Promise<BarcodeHits | null> {
  const bs = await sk.externalSources.sources.getSetByBarcode(barcode);
  if (bs) return fromBrickset(sk, bs, 'brickset-item');
  const rb = await sk.externalSources.sources.rebrickableJson(`/lego/sets/${barcode}-1/`, RbSet);
  return rb?.set_num ? barcodeResult(sk, rb.set_num, rb.name ?? null, 'rebrickable-direct', { rb }) : null;
}

/** Brickset's number only where Rebrickable lists no other (src/sets/setNumbers.ts). */
async function fromBrickset(
  sk: SetsContext,
  bs: BricksetIdentity & { set_number: string },
  source: string,
): Promise<BarcodeHits> {
  const r = await rebrickableNumber(sk, bs.set_number, bs);
  await rememberResolution(sk, r);
  return barcodeResult(sk, r.set_number, bs.name, source, { fallbackImage: bs.image_url, rb: r.rb });
}
