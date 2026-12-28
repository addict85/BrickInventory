/** argon2id: no limit of 72 bytes, and memory costs slow down graphics cards when guessing. Old bcrypt hashes
 * still apply until the next login replaces them (loginCheck.ts). */
import { hash, hashSync, verify } from '@node-rs/argon2';
import { bcryptPool, hashGate } from './hashLimit';

/** RFC 9106's memory-constrained choice (64 MiB, 3 passes), above OWASP's floor of 19 MiB: memory is what a
 * guessing GPU lacks. hashGate caps concurrent hashes at four, so at most 256 MiB besides the 384 MiB heap in
 * the 1 GiB app container. Older hashes differ in ARGON2_PREFIX and are replaced at the next login.
 * @internal only tests read it */
export const ARGON2_COST = { memoryCost: 65_536, timeCost: 3, parallelism: 1 } as const;
/** @internal only tests read it */
export const ARGON2_PREFIX = `$argon2id$v=19$m=${ARGON2_COST.memoryCost},t=${ARGON2_COST.timeCost},p=${ARGON2_COST.parallelism}$`;

/** A hash with a different method or different costs is rebuilt after the login. */
export const needsNewHash = (saved: string): boolean => !saved.startsWith(ARGON2_PREFIX);

export function passwordFits(password: string | null | undefined, saved: string, priority = false): Promise<boolean> {
  const p = String(password);
  return hashGate.run(() => compareOne(p, saved), priority);
}

const compareOne = (p: string, saved: string): Promise<boolean> =>
  saved.startsWith('$argon2') ? verify(saved, p) : bcryptPool.compare(p, saved);

const bcryptDummies = new Map<number, Promise<string>>();
const bcryptDummy = (cost: number): Promise<string> => {
  const known = bcryptDummies.get(cost);
  if (known) return known;
  const dummy = bcryptPool.hash('nonexistent-account-placeholder', cost);
  bcryptDummies.set(cost, dummy);
  return dummy;
};

/** While old bcrypt hashes exist (`legacyCost` = their highest cost), every check runs one argon2 and one
 * bcrypt compare: the real hash and a dummy of the other kind. Otherwise a dormant bcrypt account would take
 * far longer than an unknown name or an argon2 account, and the answer's time would tell it exists.
 * @param saved the account's hash, or the argon2 dummy for an unknown name */
// compat: bcrypt-hashes
export function passwordFitsEvenly(
  password: string | null | undefined,
  saved: string,
  legacyCost: number | null,
  priority = false,
): Promise<boolean> {
  if (legacyCost === null) return passwordFits(password, saved, priority);
  const p = String(password);
  return hashGate.run(async () => {
    const other = saved.startsWith('$argon2') ? await bcryptDummy(legacyCost) : DUMMY_HASH;
    const [fits] = await Promise.all([compareOne(p, saved), compareOne(p, other)]);
    return fits;
  }, priority);
}

export function hashPassword(password: string | null | undefined): Promise<string> {
  return hashGate.run(() => hash(String(password), ARGON2_COST));
}

/** Only at startup (first account, comparison value for unknown names), before requests come. */
export function hashPasswordImmediately(password: string): string {
  return hashSync(password, ARGON2_COST);
}

/** For unknown names: the check then takes the same time as for an account with a current hash. */
export const DUMMY_HASH = hashPasswordImmediately('nonexistent-account-placeholder');
