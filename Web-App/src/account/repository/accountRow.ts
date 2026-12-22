// The account row as the repository hands it out, its sealed columns opened.
import { accountAddressContext, accountNameContext, unseal } from '../../infra/personalData';

export interface Account {
  id: number;
  username: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  is_admin: boolean;
  is_active: boolean;
  email_verified: boolean;
  must_change_password: boolean;
  created_at: Date;
  [column: string]: unknown;
}

export type Sealed = {
  id: number;
  email?: string | null;
  new_email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
};

/** Address and names leave the repository only opened: callers and API answers never see ciphertext. */
export function opened<T extends Sealed>(row: T): T;
export function opened<T extends Sealed>(row: T | undefined): T | undefined;
export function opened<T extends Sealed>(row: T | undefined): T | undefined {
  if (!row) return row;
  const address = accountAddressContext(row.id);
  const out = { ...row };
  if ('email' in row) out.email = unseal(row.email, address);
  if ('new_email' in row) out.new_email = unseal(row.new_email, address);
  if ('first_name' in row) out.first_name = unseal(row.first_name, accountNameContext(row.id, 'first_name'));
  if ('last_name' in row) out.last_name = unseal(row.last_name, accountNameContext(row.id, 'last_name'));
  return out;
}
