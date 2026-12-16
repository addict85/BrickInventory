/** As soon as ONE acquisition is used, the set counts as used — the same
 * rule as the display, so that price and profit calculation do not diverge. */
export function effectiveCondition(set: { acq_count?: number; used_count?: number } | null | undefined): 'N' | 'U' {
  const acqCount = set?.acq_count ?? 0;
  const usedCount = set?.used_count ?? 0;
  if (acqCount > 0) return usedCount > 0 ? 'U' : 'N';
  return 'N';
}
