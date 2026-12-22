import { createHash } from 'node:crypto';
import type { PartsContext } from './context';

/** The cursor names the scope it was read for: a household that gained or lost an account starts over. */
function scopeTag(uids: number[]): string {
  return createHash('sha256')
    .update([...uids].sort((a, b) => a - b).join(','))
    .digest('hex')
    .slice(0, 12);
}

/** Where GET /parts/changes continues for [uids]; taken before the list is read (changeHorizon). */
export async function changesCursor(k: PartsContext, uids: number[]): Promise<string> {
  return `${await k.partsList.changeHorizon()}.${scopeTag(uids)}`;
}

/** The transaction id in [since], or null when it is no cursor of this scope. */
export function parsedCursor(since: string | null | undefined, uids: number[]): string | null {
  const m = /^(\d{1,20})\.([0-9a-f]{12})$/.exec(since ?? '');
  return m?.[1] && m[2] === scopeTag(uids) ? m[1] : null;
}
