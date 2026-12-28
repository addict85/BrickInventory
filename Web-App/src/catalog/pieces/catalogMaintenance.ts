import { ALLOWED_IMAGE_HOSTS, hostAllowed } from '../../infra/externalAddresses';
import { colorId as readColor } from '../../contract/input';
import * as master from '../repository/catalogMaster';
import type { CatalogContext } from '../context';

type Writer = master.Writer;

// The description applies to all accounts and lives only in the catalog (migration 0034).

/** `null` means: from a verified source, otherwise the account that typed it
 * in. Typed-in data ends up in that account's own details, never in the shared catalog. */
type From = number | null;

const nullIfEmpty = (v: string | null | undefined): string | null =>
  v === undefined || v === null || v === '' ? null : v;
/** A typed-in image only from the hosts the image proxy shows anyway. */
const imageInput = (url: string | null, fromValue: From): string | null =>
  url !== null && fromValue !== null && !hostAllowed(url, ALLOWED_IMAGE_HOSTS) ? null : url;

export async function rememberPart(
  k: CatalogContext,
  partNumber: string,
  partName?: string | null,
  categoryName?: string | null,
  dbh: Writer = k.db,
  fromValue: From = null,
) {
  if (!partNumber) return;
  // 'Unknown' is the absence of a category and must not block a later, real
  // value.
  const name = nullIfEmpty(partName);
  const category = nullIfEmpty(categoryName) === 'Unknown' ? null : nullIfEmpty(categoryName);
  if (fromValue !== null) {
    await master.writePartOwn(dbh, fromValue, partNumber, name, category);
    return;
  }
  await master.writePartCatalog(dbh, partNumber, name, category);
}

/** Per part AND color — a red brick looks different from a blue one. */
export async function rememberPartColor(
  k: CatalogContext,
  partNumber: string,
  colorId: number | null | undefined,
  colorName?: string | null,
  colorHex?: string | null,
  imageUrl?: string | null,
  imageLocal?: string | null,
  dbh: Writer = k.db,
  fromValue: From = null,
) {
  if (!partNumber) return;
  // Without a value NO_COLOR applies, never 0 (black).
  const color = readColor(colorId);
  const name = nullIfEmpty(colorName),
    code = nullIfEmpty(colorHex);
  const image = imageInput(nullIfEmpty(imageUrl), fromValue);
  // image_local is only written by the server itself (downloaded file).
  if (fromValue !== null) {
    await master.writePartColorOwn(dbh, fromValue, partNumber, color, name, code, image);
    return;
  }
  await master.writePartColor(dbh, partNumber, color, name, code, image, imageLocal ?? null);
}

export async function rememberMinifig(
  k: CatalogContext,
  figNumber: string,
  figName?: string | null,
  imageUrl?: string | null,
  imageLocal?: string | null,
  dbh: Writer = k.db,
  fromValue: From = null,
) {
  if (!figNumber) return;
  const name = nullIfEmpty(figName);
  const image = imageInput(nullIfEmpty(imageUrl), fromValue);
  if (fromValue !== null) {
    await master.writeMinifigOwn(dbh, fromValue, figNumber, name, image);
    return;
  }
  await master.writeMinifigCatalog(dbh, figNumber, name, image, imageLocal ?? null);
}

/** Only quantity and spare-part flag; name, color and image are kept per part
 * in the catalogs. */
export async function rememberSetPart(
  k: CatalogContext,
  setNumber: string,
  partNumber: string,
  colorId: number | string | null | undefined,
  quantity: number,
  isSpare = false,
  dbh: Writer = k.db,
) {
  if (!setNumber || !partNumber) return;
  await master.writeSetPart(dbh, setNumber, partNumber, readColor(colorId), quantity || 1, isSpare);
}

/** Like rememberSetPart for many sets at once; a key named twice counts once (ON CONFLICT
 * must not hit a row twice in one statement). */
export async function rememberSetPartQuantities(
  k: CatalogContext,
  rows: { setNumber: string; partNumber: string; colorId: number | null | undefined; quantity: number }[],
  dbh: Writer = k.db,
) {
  const list = perKey(
    rows.filter(r => r.setNumber && r.partNumber).map(r => ({ ...r, colorId: readColor(r.colorId) })),
    r => `${r.setNumber}|${r.partNumber}|${r.colorId}`,
  );
  if (!list.length) return;
  await master.writeSetPartQuantities(
    dbh,
    list.map(r => r.setNumber),
    list.map(r => r.partNumber),
    list.map(r => r.colorId),
    list.map(r => r.quantity || 1),
  );
}

export interface SetPartRow {
  partNumber: string;
  partName: string | null;
  category: string | null;
  colorId: number;
  colorName: string | null;
  colorHex: string | null;
  imageUrl: string | null;
  imageLocal: string | null;
  quantity: number;
  isSpare: boolean;
  blNumber?: string | null;
}

function perKey<T>(rows: T[], key: (row: T) => string, mix?: (a: T, b: T) => T): T[] {
  const m = new Map<string, T>();
  for (const row of rows) {
    const k = key(row),
      previous = m.get(k);
    m.set(k, previous === undefined ? row : mix ? mix(previous, row) : previous);
  }
  return [...m.values()];
}

/** Three statements instead of three per part. ON CONFLICT DO UPDATE must not hit a row
 * twice, so they are merged per key beforehand: the
 * part quantity adds up; it is a spare part only if all of them are. */
export async function rememberSetPartRows(
  k: CatalogContext,
  setNumber: string,
  rows: SetPartRow[],
  dbh: Writer = k.db,
) {
  if (!setNumber || !rows.length) return;
  const parts = perKey(rows, row => row.partNumber);
  const category = (v: string | null) => (nullIfEmpty(v) === 'Unknown' ? null : nullIfEmpty(v));
  await master.writePartsCatalog(
    dbh,
    parts.map(row => row.partNumber),
    parts.map(row => nullIfEmpty(row.partName)),
    parts.map(row => category(row.category)),
  );

  const colors = perKey(rows, row => `${row.partNumber}|${row.colorId}`);
  await master.writePartColors(
    dbh,
    colors.map(row => row.partNumber),
    colors.map(row => row.colorId),
    colors.map(row => nullIfEmpty(row.colorName)),
    colors.map(row => nullIfEmpty(row.colorHex)),
    colors.map(row => nullIfEmpty(row.imageUrl)),
    colors.map(row => row.imageLocal),
  );

  const list = perKey(
    rows.map(row => ({ ...row })),
    row => `${row.partNumber}|${row.colorId}`,
    (a, b) => {
      if (a.isSpare === b.isSpare) return { ...a, quantity: a.quantity + b.quantity };
      return a.isSpare ? b : a;
    },
  );
  await master.writeSetParts(
    dbh,
    setNumber,
    list.map(row => row.partNumber),
    list.map(row => row.colorId),
    list.map(row => row.quantity || 1),
    list.map(row => row.isSpare),
  );
}

export async function rememberMinifigs(
  k: CatalogContext,
  minifigs: { figNumber: string; figName: string | null; imageUrl: string | null }[],
  dbh: Writer = k.db,
) {
  const f = perKey(
    minifigs.filter(x => x.figNumber),
    x => x.figNumber,
  );
  if (!f.length) return;
  await master.writeMinifigsCatalog(
    dbh,
    f.map(x => x.figNumber),
    f.map(x => nullIfEmpty(x.figName)),
    f.map(x => nullIfEmpty(x.imageUrl)),
  );
}

/** Without COALESCE: after a real download the new path is correct, the
 * old one may point nowhere. */
export async function setPartImageLocal(
  k: CatalogContext,
  partNumber: string,
  colorId: number | string,
  imageLocal: string,
  dbh: Writer = k.db,
) {
  if (!partNumber || !imageLocal) return;
  await master.writePartImageLocal(dbh, partNumber, readColor(colorId), imageLocal);
}

export async function rememberSetMinifigs(
  k: CatalogContext,
  setNumber: string,
  minifigs: { figNumber: string; quantity?: number | null | undefined }[],
  dbh: Writer = k.db,
) {
  const f = perKey(
    minifigs.filter(x => x.figNumber),
    x => x.figNumber,
  );
  if (!setNumber || !f.length) return;
  await master.writeSetMinifigs(
    dbh,
    setNumber,
    f.map(x => x.figNumber),
    f.map(x => Math.max(1, Number(x.quantity) || 1)),
  );
}

/** Only where none exists yet. */
export async function rememberMinifigImageAddress(
  k: CatalogContext,
  figNumber: string,
  imageUrl: string,
  dbh: Writer = k.db,
) {
  if (!figNumber || !imageUrl) return;
  await master.writeMinifigImageAddress(dbh, figNumber, imageUrl);
}

/** OVERWRITE — like setPartImageLocal. */
export async function setMinifigImageLocal(
  k: CatalogContext,
  figNumber: string,
  imageLocal: string,
  dbh: Writer = k.db,
) {
  if (!figNumber || !imageLocal) return;
  await master.writeMinifigImageLocal(dbh, figNumber, imageLocal);
}

/** Asked before every Rebrickable lookup so that known data costs nothing. */
export interface CatalogPart {
  name: string | null;
  category: string | null;
  /** Only as an https URL; a local path counts for `hasImage`, not here. */
  image: string | null;
  hasImage: boolean;
  /** Set lists carry no images of their own; theirs are attached to the color. */
  imageSource: 'color' | 'generic' | null;
  imageFile: string | null;
}

/** `forUser`: only that account's own details count as known; this query does not see
 * those of other accounts. */
export async function catalogPart(
  k: CatalogContext,
  partNumber: string,
  colorId: number | null,
  forUser: From = null,
): Promise<CatalogPart | null> {
  if (!partNumber) return null;
  const row = await k.catalogMaster.partFromCatalog(partNumber, colorId, forUser);
  if (!row) return null;

  const { source, url, file } = imageOf(row, colorId);
  return {
    name: row.name ?? null,
    category: row.category ?? null,
    image: url && String(url).startsWith('https:') ? String(url) : null,
    hasImage: source !== null,
    imageSource: source,
    imageFile: file ?? null,
  };
}

type CatalogPartRow = NonNullable<Awaited<ReturnType<CatalogContext['catalogMaster']['partFromCatalog']>>>;

/** The colour's own image first; the generic one only when no colour was asked for. */
function imageOf(row: CatalogPartRow, colorId: number | null) {
  if (row.color_file || row.color_url)
    return { source: 'color' as CatalogPart['imageSource'], url: row.color_url, file: row.color_file };
  if (colorId === null && row.image_generic)
    return { source: 'generic' as CatalogPart['imageSource'], url: row.image_generic, file: null };
  return { source: null as CatalogPart['imageSource'], url: null, file: null };
}

export async function catalogMinifig(
  k: CatalogContext,
  figNumber: string,
  forUser: From = null,
): Promise<{ name: string | null; image: string | null; hasImage: boolean } | null> {
  if (!figNumber) return null;
  const row = await k.catalogMaster.minifigFromCatalog(figNumber, forUser);
  if (!row) return null;
  return {
    name: row.fig_name ?? null,
    image: row.image_url && String(row.image_url).startsWith('https:') ? String(row.image_url) : null,
    hasImage: !!(row.image_local || row.image_url),
  };
}
