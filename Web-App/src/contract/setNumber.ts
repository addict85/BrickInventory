/** THE one place for the spelling: two spellings hit
 * different rows in catalog and cache. */

// Checks the version suffix, not every dash.
export function withVersion(setNumber: string | number): string {
  const s = String(setNumber);
  return /-\d+$/.test(s) ? s : `${s}-1`;
}

// One version for barcode, field, CSV.
export function normalizeSetNumber(input: unknown): string {
  let s = ((String(input).trim().split(';')[0] ?? '').trim().split(' ')[0] ?? '').trim().replace(/[^a-zA-Z0-9-]/g, '');
  if (!/-\d+$/.test(s)) s = s + '-1';
  return s;
}

/** At least one digit: "abc" otherwise silently became "abc-1" and was created as a set without
 * data; real numbers like "comcon001" all carry a digit. */
export function possibleSetNumber(normalized: string): boolean {
  return /^(?=[A-Za-z]*\d)[A-Za-z0-9]{1,20}-\d{1,3}$/.test(normalized);
}

export function withoutVersion(setNumber: string | number): string {
  return withVersion(setNumber).replace(/-\d+$/, '');
}
