/**
 * Type probe of the contract router, checked by `npm run typecheck` (tsconfig.json), never run:
 * every line under `@ts-expect-error` must stay a compile error. If one of them compiles, tsc
 * reports the needless marker — then the check is gone.
 *
 * Counter-checks (14.11.2026, each alone):
 *   A  `KeyBelow<P>` replaced by `Key` → red at "prefix does not fit".
 *   B  `endpoint(key: string, …)` instead of `K extends KeyBelow<P>` → red at all four lines
 *      (unknown key, prefix, response, path parameter).
 *   C  `Result<K>` replaced by `Record<string, unknown>` → red at "the response deviates".
 * Counter-checks (07.12.2026, each alone, seen red):
 *   D  the open contract back to `Record<string, unknown>` in Result<K> → red at "an interface fits an
 *      open contract" (index signature missing in the interface).
 *   E  Handler without FitsContract (`=> T | Promise<T>`) → red at the two "surplus field" lines
 *      (unused @ts-expect-error: the literal and the interface value both compiled).
 */
import type { ContractRouter } from '../../src/http/contractRouter';

declare const api: ContractRouter<'/api/v2'>;
declare const auth: ContractRouter<'/api/v2/auth'>;
declare const admin: ContractRouter<'/api/v2/admin'>;

// Right: method and path from the key, the response without the envelope.
api.endpoint('GET /api/v2/sets', req => ({ count: 0, total: req.queryArgs.page ?? 0, sets: [] }));
auth.endpoint('POST /api/v2/auth/qr-login/discard', req => (req.input.pickup ? {} : undefined));

// @ts-expect-error A key the contract does not know.
api.endpoint('GET /api/v2/sets/:doesNotExist/x', () => undefined);

// @ts-expect-error Prefix does not fit: the auth router hangs under /api/v2/auth.
auth.endpoint('GET /api/v2/sets', () => undefined);

// @ts-expect-error The response deviates from the contract (`count` is a number).
api.endpoint('GET /api/v2/sets', () => ({ count: 'many', total: 0, sets: [] }));

// @ts-expect-error A path parameter the key does not have.
api.endpoint('GET /api/v2/sets', req => ({ count: req.pathArgs.setNumber.length, total: 0, sets: [] }));

/** A service's result typed as an interface: it has no index signature. */
interface SetsPage {
  count: number;
  total: number;
  sets: never[];
}
declare const page: SetsPage;
api.endpoint('GET /api/v2/sets', async () => page);

interface Diagnosis {
  steps: string[];
}
declare const diagnosis: Diagnosis;
// An interface fits an open contract (a record without named fields).
admin.endpoint('POST /api/v2/admin/price-probe', () => diagnosis);

// @ts-expect-error A surplus field in a literal: the inferred return type is not checked for it by TypeScript.
api.endpoint('GET /api/v2/sets', () => ({ count: 0, total: 0, sets: [], cout: 1 }));

interface SetsPageWithMore extends SetsPage {
  internal_note: string;
}
declare const more: SetsPageWithMore;
// @ts-expect-error A surplus field in an interface value.
api.endpoint('GET /api/v2/sets', () => more);

interface WrongPage {
  count: string;
  total: number;
  sets: never[];
}
declare const wrong: WrongPage;
// @ts-expect-error An interface whose field has the wrong type.
api.endpoint('GET /api/v2/sets', () => wrong);
