import crypto from 'node:crypto';
import { countRequest } from './loginLimiter';
import type { AccountContext } from '../context';

/** `name+tag@host` reaches the same mailbox as `name@host`: counted apart, every tag would get the full
 * budget and an attacker with one mailbox would get as many mails as he likes. */
function mailbox(email: string): string {
  const lower = email.trim().toLowerCase();
  const at = lower.lastIndexOf('@');
  return at > 0 ? lower.slice(0, at).replace(/\+.*$/, '') + lower.slice(at) : lower;
}

/** Per TARGET ADDRESS, not per sender: via changing IP addresses a
 * stranger could otherwise flood a mailbox. The hash is counted so that the counter table
 * does not collect addresses. */
export async function targetThrottled(
  k: AccountContext,
  bucket: string,
  email: string,
  max: number,
  windowMs: number,
): Promise<{ waitMin: number } | null> {
  const target = crypto.createHash('sha256').update(mailbox(email)).digest('hex').slice(0, 32);
  const st = await countRequest(k, bucket, `ziel:${target}`, windowMs);
  return st.count > max ? { waitMin: st.waitMin } : null;
}

/** Per logged-in account, regardless of which address it asks for. */
export async function accountThrottled(
  k: AccountContext,
  bucket: string,
  uid: number,
  max: number,
  windowMs: number,
): Promise<{ waitMin: number } | null> {
  const st = await countRequest(k, bucket, `konto:${uid}`, windowMs);
  return st.count > max ? { waitMin: st.waitMin } : null;
}

/** Across all senders and addresses: for feedback that would reveal stored data to whoever is fast and has
 * many addresses and mailboxes. Above the limit the caller stays silent instead of answering differently. */
export async function globalThrottled(
  k: AccountContext,
  bucket: string,
  max: number,
  windowMs: number,
): Promise<boolean> {
  return (await countRequest(k, bucket, 'all', windowMs)).count > max;
}
