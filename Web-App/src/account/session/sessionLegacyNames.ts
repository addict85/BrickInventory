/** Sessions stored before the English names carry `sitzungsVersion`/`angemeldetAm`. Migration 0154
 * renames them in the store; a request served by a process of the previous version can still write
 * them back during the rollout, so the session middleware adopts them once. The new name wins.
 * prove_account (migration 0154) reads `sitzungsVersion` too; dropping it there needs a migration. */
// compat: session-legacy-names
type StoredSession = { sessionVersion?: number; signedInAt?: number } & Record<string, unknown>;

// biome-ignore lint/plugin/german-names: stored names of earlier versions
const LEGACY = { sitzungsVersion: 'sessionVersion', angemeldetAm: 'signedInAt' } as const;

export function adoptLegacySessionNames(s: StoredSession): void {
  for (const [old, now] of Object.entries(LEGACY)) {
    if (!(old in s)) continue;
    if (typeof s[now] !== 'number' && typeof s[old] === 'number') s[now] = s[old] as number;
    delete s[old];
  }
}

/** Right after the session store, before the version check reads `sessionVersion`. */
export function legacySessionNames() {
  return (req: { session?: object }, _res: unknown, next: () => void) => {
    if (req.session) adoptLegacySessionNames(req.session as StoredSession);
    next();
  };
}
