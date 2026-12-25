/** The set number is the one Rebrickable lists: parts, figures and images exist only there.
 * Brickset prints LEGO's own number (promotional 5010881) which Rebrickable may list under
 * LEGO's item number (6671145-1); the printed number stays findable as an alias. */
import type { z } from 'zod';
import { RbSet, rbPage } from '../externalSources';
import { log } from '../infra/log';
import { attempts } from '../infra/result';
import { withVersion, withoutVersion } from '../contract/setNumber';
import * as repo from './repository/setNumbers';
import type { SetsContext } from './context';

type RbSetRow = z.output<typeof RbSet>;

/** What Brickset says about a number; item numbers EU first. */
export interface BricksetIdentity {
  name: string | null;
  year: number | null;
  pieces: number | null;
  image_url: string | null;
  item_numbers?: string[];
}

export interface Resolution {
  set_number: string;
  /** The number the lookup started from, when Rebrickable lists the set under another one. */
  alias: string | null;
  via: 'known' | 'brickset_item' | 'rebrickable_search' | 'kept';
  /** Rebrickable did not answer: nothing was decided, a later run asks again. */
  disrupted: boolean;
  /** The search found more than one plausible set. */
  ambiguous: boolean;
  /** Rebrickable's own row, when the decision fetched it. */
  rb: RbSetRow | null;
  /** What Brickset said, when it was asked. */
  bs: BricksetIdentity | null;
}

/** Brickset as a value or as a loader: a loader costs quota only when Rebrickable does not know the number. */
export type BricksetSource = BricksetIdentity | null | (() => Promise<BricksetIdentity | null>);

type Knows = { state: 'known'; rb: RbSetRow | null } | { state: 'unknown' } | { state: 'disrupted' };

/** The CSV first (free), then the API; without a key the answer is "disrupted", not "unknown". */
async function rebrickableKnows(sk: SetsContext, sn: string): Promise<Knows> {
  if (await sk.catalog.rebrickableListed(sn)) return { state: 'known', rb: null };
  const sources = sk.externalSources.sources;
  if (!(await sources.getRbKey())) return { state: 'disrupted' };
  const r = await attempts(`sets:rebrickable-number ${sn}`, sources.fetchSet(sn));
  if (!r.ok) return { state: 'disrupted' };
  return r.value ? { state: 'known', rb: r.value } : { state: 'unknown' };
}

const sameName = (a: string | null | undefined, b: string | null | undefined) => {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
  return !!a && !!b && n(a) === n(b);
};

/** Without Brickset's year nothing counts as plausible: a bare number search hits unrelated sets. */
function plausible(hit: RbSetRow, bs: BricksetIdentity): boolean {
  if (!bs.year || !hit.year || Math.abs(hit.year - bs.year) > 1) return false;
  if (bs.pieces && hit.num_parts) return bs.pieces === hit.num_parts;
  return sameName(hit.name, bs.name);
}

/** The first of Brickset's item numbers that Rebrickable lists. */
async function knownItemNumber(sk: SetsContext, sn: string, bs: BricksetIdentity) {
  for (const item of bs.item_numbers ?? []) {
    const candidate = withVersion(item);
    if (candidate === sn) continue;
    const k = await rebrickableKnows(sk, candidate);
    if (k.state === 'disrupted') return 'disrupted' as const;
    if (k.state === 'known') return { candidate, rb: k.rb };
  }
  return null;
}

/** Rebrickable's number for `raw`. Order (user decision): a number Rebrickable knows stays; then
 * the EU and the NA item number as `<n>-1`; then a search, only with exactly one plausible hit.
 * Otherwise the number stays as it is. */
export async function rebrickableNumber(sk: SetsContext, raw: string, brickset: BricksetSource): Promise<Resolution> {
  const sn = withVersion(raw);
  let bs: BricksetIdentity | null = null;
  const kept = (disrupted: boolean, ambiguous = false): Resolution => ({
    set_number: sn,
    alias: null,
    via: 'kept',
    disrupted,
    ambiguous,
    rb: null,
    bs,
  });
  const own = await rebrickableKnows(sk, sn);
  if (own.state === 'known') return { ...kept(false), via: 'known', rb: own.rb };
  if (own.state === 'disrupted') return kept(true);
  bs = typeof brickset === 'function' ? await brickset() : brickset;
  if (!bs) return kept(false);
  const byItem = await knownItemNumber(sk, sn, bs);
  if (byItem === 'disrupted') return kept(true);
  if (byItem) return { ...kept(false), set_number: byItem.candidate, alias: sn, via: 'brickset_item', rb: byItem.rb };
  const found = await sk.externalSources.sources.rebrickableJson(
    `/lego/sets/?search=${encodeURIComponent(withoutVersion(sn))}&page_size=20`,
    rbPage(RbSet),
  );
  const identity = bs;
  const hits = (found?.results ?? []).filter(h => h.set_num !== sn && plausible(h, identity));
  const [hit] = hits;
  if (hits.length === 1 && hit)
    return { ...kept(false), set_number: hit.set_num, alias: sn, via: 'rebrickable_search', rb: hit };
  if (hits.length > 1)
    log.warn(
      `[set-number] ${sn}: ${hits.length} plausible Rebrickable hits (${hits.map(h => h.set_num).join(', ')}), number kept`,
    );
  return kept(false, hits.length > 1);
}

/** The alias and Rebrickable's details under the new number; Brickset's image where Rebrickable has none. */
export async function rememberResolution(sk: SetsContext, r: Resolution): Promise<void> {
  const bs = r.bs;
  if (!r.alias || r.via === 'known' || r.via === 'kept') return;
  await repo.rememberAlias(sk.db, r.alias, r.set_number, r.via);
  const rb = r.rb;
  if (rb)
    await sk.catalog.rememberSetCatalog(
      r.set_number,
      rb.name ?? null,
      rb.year ?? null,
      null,
      rb.num_parts ?? null,
      null,
      rb.set_img_url || null,
      null,
      Number(rb.theme_id) || null,
    );
  if (bs?.image_url) await sk.catalog.imageWhereMissing(r.set_number, bs.image_url);
}

/** A number someone typed or scanned before: the set it was renumbered to. */
export async function aliasTarget(sk: SetsContext, setNumber: string): Promise<string | null> {
  return repo.aliasTarget(sk.db, withVersion(setNumber));
}
