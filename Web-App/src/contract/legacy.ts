/** Routes kept for released clients announce their end: `Deprecation` (RFC 9745) from the day they were
 * marked and `Sunset` (RFC 8594) from the compat.json entry they name, the same registry check-compat.js
 * holds against the version and the calendar. */
import compat from '../../compat.json';

/** A route or answer kept for old clients; `appBelow`: only for an app sending a lower X-App-Api; `unpaged`: only
 * the whole list in one answer, asked for without page_size and cursor. A browser no longer gets that one. */
export interface Legacy {
  entry: string;
  appBelow?: number;
  unpaged?: true;
}

interface Entry {
  id: string;
  sunset?: string;
  since?: string;
}

const ENTRIES = new Map((compat.entries as Entry[]).map(e => [e.id, e]));

/** The headers for one response, or null when this client does not get the legacy form. Throws for an id
 * without sunset and since, so a wrong contract entry stops the start instead of sending nothing. */
export function legacyHeaders(l: Legacy, apiLevel: number | null): Record<string, string> | null {
  const e = ENTRIES.get(l.entry);
  if (!e?.sunset || !e.since) throw new Error(`legacy route names compat entry ${l.entry} without sunset and since`);
  if (l.appBelow !== undefined && (apiLevel === null || apiLevel >= l.appBelow)) return null;
  return {
    Deprecation: `@${Date.parse(`${e.since}T00:00:00Z`) / 1000}`,
    Sunset: new Date(`${e.sunset}T00:00:00Z`).toUTCString(),
  };
}

/** The day an entry's fallback ends, as milliseconds; code that grants the fallback stops by itself then,
 * even on an installation that is not updated in time. */
export function sunsetTime(entry: string): number {
  const e = ENTRIES.get(entry);
  if (!e?.sunset) throw new Error(`compat entry ${entry} without sunset`);
  return Date.parse(`${e.sunset}T00:00:00Z`);
}
