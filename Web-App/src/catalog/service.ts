import type * as repo from './repository/catalogSearch';

import { fileMaster, imageIfPresent, preloadImageLocals, resolveImageLocal } from '../images';
import { resolveSingle, resolveViaInterface } from './bricklinkLink';
import { forSet } from './priceComparison';
import { newestInventory } from './rbInventory';
import { withVersion } from '../contract/setNumber';
import { Cache } from '../infra/cache';
import { attempts } from '../infra/result';
import { failDomain, notFound } from '../infra/errorTexts';
import { reportError } from '../infra/error';
import { keysetRequest, nextCursor } from '../infra/keyset';
import { RebrickableLocked, RebrickableThrottled } from '../externalSources';
import { setDetails } from './rebrickableCatalog';
import type { CatalogContext } from './context';

// rb_themes changes at most daily; the tree is built once per access
// and remembered for an hour because every filter needs it.
type ThemeNode = repo.Theme;
type ThemeTree = { byId: Map<number, ThemeNode>; children: Map<number, number[]>; pathName: Map<number, string> };
const THEME_CACHE_TTL = 60 * 60 * 1000;
const themesStorage = (k: CatalogContext) =>
  k.compartments.slot('themeTree', () => new Cache<0, ThemeTree>(1, { ms: THEME_CACHE_TTL, now: () => k.clock.now() }));

async function getThemeTree(k: CatalogContext): Promise<ThemeTree> {
  const remembered = themesStorage(k).get(0);
  if (remembered) return remembered;
  const rows = await k.catalogSearch.themes();
  const byId = new Map<number, ThemeNode>();
  const children = new Map<number, number[]>();
  for (const r of rows) {
    byId.set(r.id, r);
    if (r.parent_id != null) {
      if (!children.has(r.parent_id)) children.set(r.parent_id, []);
      children.get(r.parent_id)!.push(r.id);
    }
  }
  // Cycle-safe.
  const pathName = new Map<number, string>();
  const resolvePath = (id: number, seen: Set<number>): string => {
    const finished = pathName.get(id);
    if (finished !== undefined) return finished;
    const node = byId.get(id);
    if (!node) return '';
    let name = node.name || '';
    if (node.parent_id != null && !seen.has(node.parent_id)) {
      seen.add(id);
      const parent = resolvePath(node.parent_id, seen);
      if (parent) name = `${parent} › ${name}`;
    }
    pathName.set(id, name);
    return name;
  };
  for (const id of byId.keys()) resolvePath(id, new Set([id]));
  const tree = { byId, children, pathName };
  themesStorage(k).set(0, tree);
  return tree;
}

function descendantIds(tree: Awaited<ReturnType<typeof getThemeTree>>, rootId: number): number[] {
  const out: number[] = [];
  const stack = [rootId];
  const seen = new Set<number>();
  while (stack.length) {
    const id = stack.pop();
    // The type of Array.pop() does not know the loop condition.
    if (id === undefined) break;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    for (const c of tree.children.get(id) || []) stack.push(c);
  }
  return out;
}

export async function catalogMeta(k: CatalogContext) {
  const tree = await getThemeTree(k);
  const [counts, years, yearCounts] = await Promise.all([
    k.catalogSearch.setsPerTheme(),
    k.catalogSearch.yearRange(),
    k.catalogSearch.setsPerYear(),
  ]);
  const direct = new Map<number, number>();
  for (const c of counts) direct.set(c.theme_id, c.n);
  const themes: Array<{ id: number; name: string; set_count: number }> = [];
  for (const id of tree.byId.keys()) {
    let total = 0;
    for (const d of descendantIds(tree, id)) total += direct.get(d) || 0;
    if (total > 0) themes.push({ id, name: tree.pathName.get(id) || '', set_count: total });
  }
  themes.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return { themes, year_min: years?.year_min || null, year_max: years?.year_max || null, year_counts: yearCounts };
}

export interface CatalogFilter {
  q: string;
  themeId: number | null;
  yearFrom?: number | null;
  yearTo?: number | null;
}

async function choose(k: CatalogContext, f: CatalogFilter): Promise<repo.CatalogChoice> {
  return {
    q: f.q,
    themesIds: f.themeId ? descendantIds(await getThemeTree(k), f.themeId) : null,
    ofYear: f.yearFrom ?? null,
    untilYear: f.yearTo ?? null,
  };
}

/** NULL years come first in descending order, as in the list. */
export async function yearDistribution(k: CatalogContext, userId: number, f: CatalogFilter, descending: boolean) {
  const scope = await k.household.scopeIds(userId);
  return k.catalogSearch.setsPerYearFiltered(scope, await choose(k, { q: f.q, themeId: f.themeId }), descending);
}

/** `keyset`: page by cursor (keysetRequest); the count runs on its first page or when asked for. */
export async function catalogPage(
  k: CatalogContext,
  userId: number,
  f: CatalogFilter,
  sortRaw: unknown,
  page: number,
  limit: number,
  keyset: { cursor?: string | undefined; with_total?: boolean | undefined } = {},
) {
  const choice = await choose(k, f);
  const scope = await k.household.scopeIds(userId);
  const ks = keysetRequest(keyset.cursor, k.catalogSearch.catalogKeyLength(sortRaw), keyset.with_total);
  const [counted, sets] = await Promise.all([
    ks?.knownTotal != null ? null : k.catalogSearch.catalogCount(scope, choice),
    k.catalogSearch.catalogRows(scope, choice, sortRaw, limit, (page - 1) * limit, ks?.after ?? null),
  ]);
  const total = counted ?? ks?.knownTotal ?? 0;
  const tree = await getThemeTree(k);
  await preloadImageLocals(sets.map(s => s.image_local));
  // The list triggers no image work; missing images are fetched by the image proxy.
  return {
    total,
    page,
    page_size: limit,
    pages: Math.max(1, Math.ceil(total / limit)),
    sets: sets.map(s => ({
      ...s,
      image_local: resolveImageLocal(s.image_local) ?? null,
      theme_name: tree.pathName.get(s.theme_id) || null,
    })),
    ...(ks ? { next_cursor: nextCursor(sets, limit, total, r => k.catalogSearch.catalogSortKey(sortRaw, r)) } : {}),
  };
}

export const catalogLoaded = async (k: CatalogContext) => !(await k.catalogSearch.catalogEmpty());

/** A set the local catalog lacks. A loaded catalog answers "unknown" itself; before the first sync
 * Rebrickable's API decides, and a failure names what can be done about it: enter the key, wait, or
 * check the server's connection. Returns when Rebrickable knows the set. */
export async function checkMissingSet(k: CatalogContext, raw: string): Promise<void> {
  if (await catalogLoaded(k)) notFound('set_not_in_catalog');
  if (!(await k.externalSources.sources.getRbKey())) failDomain('unavailable', 'rebrickable_key_missing');
  let known: unknown;
  try {
    known = await setDetails(k, raw);
  } catch (e) {
    if (e instanceof RebrickableLocked && e.reason === 'no_key') failDomain('unavailable', 'rebrickable_key_missing');
    if (e instanceof RebrickableLocked || e instanceof RebrickableThrottled)
      failDomain('unavailable', 'rebrickable_throttled');
    reportError('catalog:rebrickable-check', e);
    failDomain('upstream', 'rebrickable_unreachable');
  }
  if (!known) notFound('set_not_in_catalog');
}

/** What a read-only view (a share's guest) shows of one catalog set: from the server's own tables only,
 * without the BrickLink check or the image download catalogSet() may start. */
export async function catalogFacts(k: CatalogContext, scope: number[], raw: string) {
  const set = await k.catalogSearch.catalogRow(scope, withVersion(raw.trim()));
  if (!set) return null;
  const tree = await getThemeTree(k);
  const bricklink = await resolveSingle(k, set.set_number);
  return {
    theme_name: tree.pathName.get(set.theme_id) || null,
    num_parts: set.num_parts ?? null,
    minifigs: set.catalog_minifigs ?? null,
    bricklink_url: bricklink.url ?? null,
    price_comparison_url: forSet(set.set_number, set.name),
  };
}

export async function catalogSet(k: CatalogContext, userId: number, raw: string) {
  const n = withVersion(raw.trim());
  const set = await k.catalogSearch.catalogRow(await k.household.scopeIds(userId), n);
  if (!set) return null;
  const invId = await newestInventory(k, n);
  const m = invId ? await k.catalogSearch.minifigsInInventory(invId) : undefined;
  const tree = await getThemeTree(k);
  // Checking against BrickLink happens only here, on an opened page.
  let bricklink = await resolveSingle(k, set.set_number);
  // If the check fails, the link stays marked as unverified (resolved: false).
  if (!bricklink.resolved) {
    const r = await attempts('catalog:bricklink', resolveViaInterface(k, set.set_number));
    if (r.ok) bricklink = r.value;
  }
  let image_local = await imageIfPresent(set.image_local ?? `/images/sets/${fileMaster(set.set_number)}.jpg`);
  // Now store permanently; the preview and the entry in set_catalog are done by the image job.
  if (!image_local && set.image_url) {
    // Without a file the page shows image_url; the image job fetches it later.
    const r = await attempts('catalog:download-set-image', k.images.loadSetImage(set.image_url, set.set_number));
    image_local = r.ok ? r.value : null;
    if (image_local) k.images.rememberUsed(String(set.image_url || ''), set.set_number);
  }
  const { catalog_minifigs, ...row } = set;
  return {
    ...row,
    image_local,
    theme_name: tree.pathName.get(set.theme_id) || null,
    // Same order as the set detail: Brickset's count first, then the Rebrickable inventory. A set
    // without an inventory said 0 here while its detail said 2.
    minifigs: catalog_minifigs ?? m?.n ?? 0,
    bricklink,
    price_comparison_url: forSet(set.set_number, set.name),
  };
}
