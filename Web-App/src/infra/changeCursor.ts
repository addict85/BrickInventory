import { createHash } from 'node:crypto';

/** The cursor names the scope it was read for: a household that gained or lost an account starts over. */
function scopeTag(uids: number[]): string {
  return createHash('sha256')
    .update([...uids].sort((a, b) => a - b).join(','))
    .digest('hex')
    .slice(0, 12);
}

/** The cursor of a list of changes: [horizon], the oldest transaction still open when the list was read. */
export function changesCursorOf(horizon: string, uids: number[]): string {
  return `${horizon}.${scopeTag(uids)}`;
}

/** The transaction id in [since], or null when it is no cursor of this scope. */
export function parsedChangesCursor(since: string | null | undefined, uids: number[]): string | null {
  const m = /^(\d{1,20})\.([0-9a-f]{12})$/.exec(since ?? '');
  return m?.[1] && m[2] === scopeTag(uids) ? m[1] : null;
}
