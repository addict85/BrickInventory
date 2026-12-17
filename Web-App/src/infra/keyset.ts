import { failDomain } from './errorTexts';

/** Keyset pages: the next page starts after the last row's sort key instead of skipping OFFSET rows,
 * so a deep page costs as much as the first. The cursor is opaque to the client. */

export type KeyValue = string | number | null;

/** One sort column as ORDER BY names it, with PostgreSQL's default NULL placement. */
export interface KeyColumn {
  sql: string;
  descending: boolean;
}

/** The cursor carries the total of the first page, so a later page needs no COUNT and still names it. */
interface Cursor {
  key: KeyValue[];
  total: number;
}

function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify({ k: c.key, t: c.total })).toString('base64url');
}

/** null for a cursor that is not one of ours or belongs to another sort order. */
function decodeCursor(cursor: string, length: number): Cursor | null {
  let parsed: { k?: unknown; t?: unknown } | null;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const key = parsed?.k;
  const total = parsed?.t;
  if (!Array.isArray(key) || key.length !== length || !Number.isSafeInteger(total) || (total as number) < 0)
    return null;
  const valid = key.every(v => v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)));
  return valid ? { key: key as KeyValue[], total: total as number } : null;
}

/** The condition "comes after `values`" in the order of `columns`, NULLs placed as PostgreSQL's defaults
 * do (last ascending, first descending). The last column must make the order unique. Values go into
 * `params`; the returned SQL refers to them by number. */
export function afterKey(columns: KeyColumn[], values: KeyValue[], params: unknown[]): string {
  const param = (v: KeyValue) => {
    params.push(v);
    return `$${params.length}`;
  };
  const after = (c: KeyColumn, v: KeyValue): string => {
    if (v === null) return c.descending ? `(${c.sql}) IS NOT NULL` : 'FALSE';
    const p = param(v);
    return c.descending ? `(${c.sql}) < ${p}` : `((${c.sql}) > ${p} OR (${c.sql}) IS NULL)`;
  };
  const equal = (c: KeyColumn, v: KeyValue): string => (v === null ? `(${c.sql}) IS NULL` : `(${c.sql}) = ${param(v)}`);
  const level = (i: number): string => {
    const c = columns[i]!;
    const v = values[i] ?? null;
    if (i === columns.length - 1) return after(c, v);
    return `(${after(c, v)} OR (${equal(c, v)} AND ${level(i + 1)}))`;
  };
  return level(0);
}

/** A list asked page by page with `cursor` (empty for the first page). Without it the list pages
 * with OFFSET and counts every page, as older apps expect. */
export interface KeysetRequest {
  after: KeyValue[] | null;
  /** The total the first page counted; null when this page must count. */
  knownTotal: number | null;
}

export function keysetRequest(cursor: unknown, keyLength: number, withTotal: unknown): KeysetRequest | null {
  if (typeof cursor !== 'string') return null;
  if (cursor === '') return { after: null, knownTotal: null };
  const c = decodeCursor(cursor, keyLength);
  if (!c) failDomain('invalid', 'cursor_invalid');
  const fresh = withTotal === true || withTotal === '1';
  return { after: c.key, knownTotal: fresh ? null : c.total };
}

/** The cursor after the last row of a full page; null when the list ends here. */
export function nextCursor<R>(rows: R[], size: number, total: number, keyOf: (r: R) => KeyValue[]): string | null {
  const last = rows.at(-1);
  return rows.length >= size && last ? encodeCursor({ key: keyOf(last), total }) : null;
}
