/** Brick Owl's numbers beside BrickLink's: written by the Brick Owl job whichever price service is chosen, so the
 * administrator can switch at any time without a new import. */
import type { BlKind } from '../readPort';
import type { CatalogContext } from '../context';

export interface BoPair {
  id: string;
  boid: string;
}

const BLOCK = 5000;

/** A part's price stands under its BOID with the colour (`44980-38`); the mapping holds the part alone. */
const withoutColor = (kind: BlKind, boid: string) => (kind === 'part' ? boid.replace(/-\d+$/, '') : boid);

/** One BOID per number. Brick Owl can name several (duplicates it has not merged): the lowest, so that every run
 * decides alike and a price does not change its source from one day to the next. */
export function onePerNumber(kind: BlKind, pairs: BoPair[]): BoPair[] {
  const best = new Map<string, string>();
  for (const p of pairs) {
    const boid = withoutColor(kind, p.boid);
    const known = best.get(p.id);
    if (known === undefined || Number.parseInt(boid, 10) < Number.parseInt(known, 10)) best.set(p.id, boid);
  }
  return [...best].map(([id, boid]) => ({ id, boid }));
}

async function inBlocks(pairs: BoPair[], write: (ids: string[], boids: string[]) => Promise<void>): Promise<void> {
  for (let i = 0; i < pairs.length; i += BLOCK) {
    const part = pairs.slice(i, i + BLOCK);
    await write(
      part.map(p => p.id),
      part.map(p => p.boid),
    );
  }
}

/** @param replace  the leading list corrects a number, a later one only fills gaps */
export async function rememberBoIds(k: CatalogContext, kind: BlKind, pairs: BoPair[], replace: boolean): Promise<void> {
  await inBlocks(onePerNumber(kind, pairs), (ids, boids) => k.boMapping.writeBoIds(kind, ids, boids, replace));
}

export async function rememberBoIdsByBlNumber(k: CatalogContext, kind: BlKind, pairs: BoPair[]): Promise<void> {
  await inBlocks(onePerNumber(kind, pairs), (ids, boids) => k.boMapping.writeBoIdsByBlNumber(kind, ids, boids));
}

export async function rememberBoColors(k: CatalogContext, pairs: { blColor: number; boColor: number }[]) {
  if (!pairs.length) return;
  await k.boMapping.writeBoColors(
    pairs.map(p => p.blColor),
    pairs.map(p => p.boColor),
  );
}

/** The BOID a price is listed under, null while none is known. A colour Brick Owl does not know means no price:
 * the part's price in another colour would be a wrong one. */
export async function priceBoid(
  k: CatalogContext,
  kind: BlKind,
  number: string,
  blColor: number | null = null,
): Promise<string | null> {
  const boid = await k.boMapping.boidOf(kind, number);
  if (!boid || !blColor) return boid;
  const color = await k.boMapping.boColorOf(blColor);
  return color === null ? null : `${boid}-${color}`;
}
