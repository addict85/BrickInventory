/** Reads the X-Request-Proof header; the rule that checks it lives in src/devices/requestProof.ts. Both the
 * account's bearer tokens and the guest sessions of shares carry the same header. */
import { REQUEST_PROOF } from '../contract/device';

/** The header's fields; the same shape as `Proof` in src/devices, which src/http may not import. */
export interface ProofFields {
  v?: 2 | 3;
  ts: number;
  nonce: string;
  body: string;
  sig: string;
}

const FIELDS: Record<keyof ProofFields, RegExp> = REQUEST_PROOF.fields;

/** `[v=2|3;]ts=…;nonce=…;body=…;sig=…`, each field at most once, all but `v` required; anything else is
 * malformed, not missing. */
export function readProof(raw: string | string[] | undefined): ProofFields | 'malformed' | null {
  if (raw === undefined) return null;
  if (typeof raw !== 'string') return 'malformed';
  const seen = new Map<string, string>();
  for (const part of raw.split(';')) {
    const at = part.indexOf('=');
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (at < 1 || seen.has(name) || !Object.hasOwn(FIELDS, name)) return 'malformed';
    if (!FIELDS[name as keyof ProofFields].test(value)) return 'malformed';
    seen.set(name, value);
  }
  const [ts, nonce, body, sig] = (['ts', 'nonce', 'body', 'sig'] as const).map(n => seen.get(n));
  if (!ts || !nonce || !body || !sig) return 'malformed';
  const v = seen.get('v');
  return { ...(v ? { v: v === '3' ? (3 as const) : (2 as const) } : {}), ts: Number(ts), nonce, body, sig };
}
