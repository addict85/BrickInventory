import type { TxOptions, Access } from './access';
import { inSystemContext, rowsContext } from './accountContext';

/** Binds the access (database or context) to a function; the compiler checks that
 * it takes it as the first parameter. `bound(k)(f)` keeps the type parameters of a generic f. */
export function bound<Z>(access: Z): <A extends unknown[], R>(f: (access: Z, ...a: A) => R) => (...a: A) => R;
export function bound<Z, A extends unknown[], R>(access: Z, f: (access: Z, ...a: A) => R): (...a: A) => R;
export function bound<Z>(access: Z, f?: (access: Z, ...a: unknown[]) => unknown): unknown {
  const apply =
    <A extends unknown[], R>(g: (access: Z, ...a: A) => R) =>
    (...a: A) =>
      g(access, ...a);
  return f ? apply(f) : apply;
}

/** Like bound(), plus the read contract as second parameter: what an area reads from tables of higher
 * ones is handed to it (docs/architecture.md), its repository takes it after the access. */
export function withContract<Z, L>(access: Z, l: L) {
  return <A extends unknown[], R>(f: (access: Z, l: L, ...a: A) => R) =>
    (...a: A) =>
      f(access, l, ...a);
}

/** A function of a module with `k` (and the read contract `l`) bound as first parameter(s). */
type BoundTo<K, F> = F extends (k: K, ...a: infer A) => infer R ? (...a: A) => R : never;
type BoundToContract<K, L, F> = F extends (k: K, l: L, ...a: infer A) => infer R ? (...a: A) => R : never;
type Named<M, P> = P extends keyof M ? M[P] : never;

/** Binds `k` into several functions of one module at once; a facade lists its modules, not every
 * function twice. Without `names` every export of the module is a service. The names are inferred
 * from the list alone: inferring them from the module breaks when its return types refer back to the
 * facade. Generic functions keep bound(): a mapped type would erase their type parameters. */
export function bindAll<K, M>(k: K, m: M): { [P in keyof M]: BoundTo<K, M[P]> };
export function bindAll<K, M, const N extends string>(
  k: K,
  m: M & Record<NoInfer<N>, unknown>,
  names: readonly N[],
): { [P in N]: BoundTo<K, Named<M, P>> };
export function bindAll(k: unknown, m: Record<string, unknown>, names?: readonly string[]): unknown {
  return bindEach(
    m,
    names,
    f =>
      (...a) =>
        f(k, ...a),
  );
}

/** bindAll() with the read contract as second parameter, like withContract(). */
export function bindAllWithContract<K, L, M>(k: K, l: L, m: M): { [P in keyof M]: BoundToContract<K, L, M[P]> };
export function bindAllWithContract<K, L, M, const N extends string>(
  k: K,
  l: L,
  m: M & Record<NoInfer<N>, unknown>,
  names: readonly N[],
): { [P in N]: BoundToContract<K, L, Named<M, P>> };
export function bindAllWithContract(
  k: unknown,
  l: unknown,
  m: Record<string, unknown>,
  names?: readonly string[],
): unknown {
  return bindEach(
    m,
    names,
    f =>
      (...a) =>
        f(k, l, ...a),
  );
}

type AnyFn = (...a: unknown[]) => unknown;
function bindEach(m: Record<string, unknown>, names: readonly string[] | undefined, bind: (f: AnyFn) => AnyFn) {
  const out: Record<string, AnyFn> = {};
  for (const name of names ?? Object.keys(m)) {
    const f = m[name];
    if (typeof f !== 'function') throw new TypeError(`bindAll: ${name} is not a function`);
    out[name] = bind(f as AnyFn);
  }
  return out;
}

/** Within a transaction the connection already belongs to a role: silently without a system frame the
 * call would run under row security where it expects all accounts. Enter the frame beforehand. */
export class SystemFrameInTransaction extends Error {
  constructor(reason: string) {
    super(`system frame “${reason}” inside a transaction without one: enter it before the transaction`);
  }
}

export function inSystemFrame<R>(access: { inTransaction(): boolean }, reason: string, f: () => R): R {
  if (!access.inTransaction()) return inSystemContext(reason, f);
  if (rowsContext().system) return f();
  throw new SystemFrameInTransaction(reason);
}

/** Like bound(), but in the system frame: the reason stands at the call, findable via `asSystem(`. */
export function asSystem<Z extends { inTransaction(): boolean }, A extends unknown[], R>(
  access: Z,
  reason: string,
  f: (access: Z, ...a: A) => R,
): (...a: A) => R {
  return (...a) => inSystemFrame(access, reason, () => f(access, ...a));
}

/** Bound repositories, services of lower areas and the unit of work. `transact` passes
 * `t`, built entirely on top of the transaction's connection: everything in it asks via that, without detour. */
export type Context<A extends { db: object }, Z> = A &
  Z & {
    transact<T>(fn: (t: Context<A, Z>) => Promise<T>, o?: TxOptions): Promise<T>;
  };

/** An area's context stays inside: its create function only hands out services. Only the
 * test helpers look inside (test/helpers/sources.js), via this callback on the factory. */
export type Inspect<K> = (k: K) => void;

/** A set of services that rebuilds itself on top of a transaction; state (compartments, throttles) stays shared. */
export type Area<D, Z = unknown> = D & { over(db: Z): Area<D, Z> };

function isRebuildBar(w: unknown): w is { over(db: unknown): unknown } {
  return typeof w === 'object' && w !== null && typeof (w as { over?: unknown }).over === 'function';
}

/** The dependencies over another connection: everything is inherited from `a`; own are only `db`
 * and the areas that rebuild themselves over it, each built on first use, so a transaction pays
 * for the areas it touches instead of the whole graph below. */
function overDb<Z, A extends { db: Z }>(a: A, db: Z): A {
  const from = Object.create(a) as Record<string, unknown>;
  for (const [name, value] of Object.entries(a)) {
    if (!isRebuildBar(value)) continue;
    Object.defineProperty(from, name, {
      configurable: true,
      enumerable: true,
      get: () => {
        const built = value.over(db);
        Object.defineProperty(from, name, { value: built, enumerable: true, writable: true });
        return built;
      },
    });
  }
  from.db = db;
  return from as A;
}

/** The context per connection, built once: the root over `a.db`, every other one on top of
 * overDb(). The outermost level's access is the same per connection (db/database.ts,
 * connectionAccess), so only a new connection or a savepoint creates one. */
function contexts<D extends Access<D> & object, A extends { db: D }, Z extends object>(
  a: A,
  access: (db: D) => Z,
): (db: D) => Context<A, Z> {
  const perDb = new WeakMap<D, Context<A, Z>>();
  const make = (deps: A): Context<A, Z> => {
    const k = Object.create(deps) as Context<A, Z>;
    Object.assign(k, access(deps.db));
    k.transact = (fn, o) => deps.db.transaction(tx => fn(at(tx.db)), o);
    return k;
  };
  const root = make(a);
  const at = (db: D): Context<A, Z> => {
    if (db === a.db) return root;
    let found = perDb.get(db);
    if (!found) {
      found = make(overDb(a, db));
      perDb.set(db, found);
    }
    return found;
  };
  return at;
}

export function buildContext<D extends Access<D> & object, A extends { db: D }, Z extends object>(
  a: A,
  access: (db: D) => Z,
): Context<A, Z> {
  return contexts(a, access)(a.db);
}

/** An area's factory: `services` closes over the context `k`. The context is built once per
 * connection (contexts()); `over(tx.db)` binds the services to the one of the transaction. */
export function buildArea<B extends Access<B> & object, A extends { db: B }, Z extends object, D extends object>(
  a: A,
  access: (db: B) => Z,
  services: (k: Context<A, Z>) => D,
  inspect?: Inspect<Context<A, Z>>,
): Area<D, B> {
  const contextAt = contexts(a, access);
  const perDb = new WeakMap<B, Area<D, B>>();
  const over = (db: B): Area<D, B> => {
    if (db === a.db) return root;
    let found = perDb.get(db);
    if (!found) {
      found = Object.assign(services(contextAt(db)), { over });
      perDb.set(db, found);
    }
    return found;
  };
  const k = contextAt(a.db);
  inspect?.(k);
  const root: Area<D, B> = Object.assign(services(k), { over });
  return root;
}

/** The reads of one request in one transaction: one connection, one account proof and one check
 * before COMMIT instead of one each per query. Inside an open transaction the body runs in it. */
export function readTogether<
  K extends { db: { inTransaction(): boolean }; transact<T>(fn: (t: K) => Promise<T>): Promise<T> },
  T,
>(k: K, fn: (t: K) => Promise<T>): Promise<T> {
  return k.db.inTransaction() ? fn(k) : k.transact(fn);
}

/** readTogether() around a service function, for its area's binding. */
export function readsTogether<
  K extends { db: { inTransaction(): boolean }; transact<T>(fn: (t: K) => Promise<T>): Promise<T> },
  A extends unknown[],
  R,
>(f: (k: K, ...a: A) => Promise<R>): (k: K, ...a: A) => Promise<R> {
  return (k, ...a) => readTogether(k, t => f(t, ...a));
}
