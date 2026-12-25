/** Personal data at rest: addresses and names are sealed per account and row (secret.ts), so a dump of
 * the database or of a copy before a migration names nobody. Lookups and uniqueness use an HMAC of the
 * normalized address next to the ciphertext. SECURITY.md#personenbezogene-daten lists the fields. */
import { context, decrypt, encrypt, isEncrypted, searchValue, searchValueOld, type Context } from './secret';

/** HKDF purpose of the stored search values: a new one would orphan every stored value. */
const ADDRESS_PURPOSE = 'account-address';

/** Trim and lower case before the HMAC, as the earlier lower(email) index compared them. */
export const normalizeAddress = (address: string): string => address.trim().toLowerCase();

export const addressSearch = (address: string): string => searchValue(ADDRESS_PURPOSE, normalizeAddress(address));

/** The current search value and, while a key rotation runs, the one under the previous key: rows the
 * rotation has not rewritten yet must still be found and still count for uniqueness. */
export function addressSearches(address: string): string[] {
  const old = searchValueOld(ADDRESS_PURPOSE, normalizeAddress(address));
  return old ? [addressSearch(address), old] : [addressSearch(address)];
}

/** One context for email, new_email and email_revert_to: the owner's SQL functions move the sealed value
 * between these columns (confirm, take back) without the key. */
export const accountAddressContext = (uid: number): Context => context('users.address', uid);
export const accountNameContext = (uid: number, column: 'first_name' | 'last_name'): Context =>
  context(`users.${column}`, uid);
export const shareFieldContext = (uid: number, id: number, column: 'email' | 'invitee_name' | 'owner_name'): Context =>
  context(`shares.${column}`, uid, id);

export function seal(value: string | null | undefined, k: Context): string | null {
  return value === undefined || value === null || value === '' ? null : encrypt(value, k);
}

/** A row the start-up backfill has not reached yet (or one a restore brought back) still holds plaintext. */
export function unseal(value: string | null | undefined, k: Context): string | null {
  if (value === undefined || value === null) return null;
  // compat: personal-data-plaintext
  if (!isEncrypted(value)) return value;
  return decrypt(value, k);
}
