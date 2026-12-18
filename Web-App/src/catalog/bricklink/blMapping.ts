// BrickLink numbers live only in bl_mapping.

import type { BlKind } from '../readPort';
import { writeBlNumbers } from '../repository/blMapping';
import type { CatalogContext } from '../context';

/** The kind is INSERTED into SQL snippets (no value can be bound there);
 * the type prevents anything else from ever ending up there. */
export type { BlKind };
/** In db/ so that repositories can insert them. */

/** Only for verified sources (Rebrickable, BrickLink); the same number means
 * "no differing one". What an account enters goes to rememberOwnBlNumber. */
export function rememberBlNumber(k: CatalogContext, kind: BlKind, rbId: string, blId: string): Promise<void> {
  return k.blMapping.writeBlNumber(kind, rbId, blId);
}

/** Applies only to this account, in all read paths before the shared mapping. */
export function rememberOwnBlNumber(
  k: CatalogContext,
  uid: number,
  kind: BlKind,
  rbId: string,
  blId: string,
): Promise<void> {
  return k.blMapping.writeBlNumberOwn(uid, kind, rbId, blId || rbId);
}

const accounts = (k: number | number[] | null | undefined): number[] => (k == null ? [] : Array.isArray(k) ? k : [k]);

/** The last entry per number. */
export async function rememberBlNumbers(
  k: CatalogContext,
  kind: BlKind,
  pairs: { rbId: string; blId: string }[],
  dbh?: { run: (sql: string, p?: unknown[]) => Promise<unknown> },
) {
  const unique = [...new Map(pairs.filter(p => p.rbId && p.blId).map(p => [p.rbId, p])).values()];
  if (!unique.length) return;
  await writeBlNumbers(
    dbh ?? k.db,
    kind,
    unique.map(p => p.rbId),
    unique.map(p => p.blId),
  );
}

/** null for "no differing one known" — no row and row without value
 * together. Whoever must tell them apart asks blFetchNumber. */
export function blNumberOf(
  k: CatalogContext,
  kind: BlKind,
  rbId: string,
  account?: number | number[] | null,
): Promise<string | null> {
  return k.blMapping.differingNumber(kind, rbId, accounts(account));
}

/** null only if it was never looked up: preloading prices does not remember
 * failures and needs this distinction. */
export function blFetchNumber(
  k: CatalogContext,
  kind: BlKind,
  rbId: string,
  account?: number | number[] | null,
): Promise<string | null> {
  return k.blMapping.effectiveNumber(kind, rbId, accounts(account));
}

// One query for many numbers; every row comes back so that nothing is asked twice.
export async function blFetchNumbers(
  k: CatalogContext,
  kind: BlKind,
  rbIds: string[],
  account?: number | number[] | null,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!rbIds.length) return out;
  const rows = await k.blMapping.effectiveNumbers(kind, rbIds, accounts(account));
  for (const row of rows) out.set(String(row.rb_id), String(row.nr));
  return out;
}

/** The catalog sync is the only writer; a duplicate color id keeps its last number. */
export async function rememberBlColorNumbers(k: CatalogContext, pairs: { colorId: number; blColorId: number }[]) {
  const unique = [...new Map(pairs.map(p => [p.colorId, p])).values()];
  if (!unique.length) return;
  await k.blMapping.writeBlColorNumbers(
    unique.map(p => p.colorId),
    unique.map(p => p.blColorId),
  );
}

/** Rebrickable color id → BrickLink color number; empty until the catalog sync loaded it. */
export async function blColorChart(k: CatalogContext): Promise<Map<number, number>> {
  const chart = new Map<number, number>();
  for (const r of await k.blMapping.blColorNumbers()) chart.set(Number(r.id), Number(r.bl_color_id));
  return chart;
}
