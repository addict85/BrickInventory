import { failDomain } from './errorTexts';

/** The query of a paged list (contract: SEITE). */
export interface PageRequest {
  page?: number | undefined;
  page_size?: number | undefined;
}

const PAGE_AT_MOST = 500;

/** The caller computes sums over the whole list so that they are the same on every
 * page. Without page_size everything comes: that is how older app versions call. */
export function pageFrom<T>(
  list: T[],
  w: PageRequest,
): { entries: T[]; total: number; page: number; page_size: number } {
  const total = list.length;
  if (!w.page_size) return { entries: list, total, page: 1, page_size: total };
  const page_size = Math.min(PAGE_AT_MOST, Math.max(1, w.page_size));
  const page = Math.max(1, w.page ?? 1);
  return { entries: list.slice((page - 1) * page_size, page * page_size), total, page, page_size };
}

/** The query of a list that also pages by cursor (contract: KEYSET). */
export interface CursorRequest extends PageRequest {
  cursor?: string | undefined;
  with_total?: boolean | undefined;
}

interface ListCursor {
  /** Index of the next page's first row when the cursor was made. */
  at: number;
  /** Identity of the row before it: the page continues after that row even when rows came or went. */
  after: string;
}

function encodeListCursor(c: ListCursor): string {
  return Buffer.from(JSON.stringify({ i: c.at, a: c.after })).toString('base64url');
}

function decodeListCursor(cursor: string): ListCursor {
  let parsed: { i?: unknown; a?: unknown } | null = null;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    parsed = null;
  }
  if (!parsed || !Number.isSafeInteger(parsed.i) || (parsed.i as number) < 0 || typeof parsed.a !== 'string')
    failDomain('invalid', 'cursor_invalid');
  return { at: parsed.i as number, after: parsed.a };
}

/** A cursor page of a list that is computed whole (its sums cover every row). Without `cursor` it is
 * pageFrom(). The cursor names the last row, so a row added or removed before it neither repeats nor
 * skips one on the next page; if that row is gone, the page continues at its old position. */
export function pageByCursor<T>(
  list: T[],
  w: CursorRequest,
  identity: (row: NoInfer<T>) => string,
): { entries: T[]; total: number; page: number; page_size: number; next_cursor?: string | null } {
  if (typeof w.cursor !== 'string') return pageFrom(list, w);
  const page_size = Math.min(PAGE_AT_MOST, Math.max(1, w.page_size || 100));
  let start = 0;
  if (w.cursor !== '') {
    const c = decodeListCursor(w.cursor);
    const near = list[c.at - 1];
    if (near && identity(near) === c.after) start = c.at;
    else {
      const found = list.findIndex(r => identity(r) === c.after);
      start = found >= 0 ? found + 1 : Math.min(c.at, list.length);
    }
  }
  const entries = list.slice(start, start + page_size);
  const end = start + entries.length;
  const last = entries.at(-1);
  const next_cursor = end < list.length && last ? encodeListCursor({ at: end, after: identity(last) }) : null;
  return { entries, total: list.length, page: Math.floor(start / page_size) + 1, page_size, next_cursor };
}

const IDENTITY_FIELDS = ['id', 'user_id', 'set_number', 'part_number', 'color_id', 'fig_number', 'condition'] as const;

/** The identity of a list row from the fields that name an inventory entry; rows of every list carry some. */
export function rowIdentity(row: object): string {
  const r = row as Record<string, unknown>;
  return JSON.stringify(IDENTITY_FIELDS.map(f => r[f] ?? null));
}
