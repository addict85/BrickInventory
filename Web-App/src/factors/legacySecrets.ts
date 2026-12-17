import { rekey } from '../infra/secret';
import { secondFactorContext } from './secondFactor';
import type { FactorsContext } from './context';

/** Bring plaintext and v1 (without context) up to v2 before a request reads them:
 * decrypt() only accepts v2 now. Runs on every start; v2 stays as it is. */
// compat: secrets-v1-upgrade
export async function encryptLegacySecrets(k: FactorsContext, o: { all?: boolean } = {}): Promise<number> {
  let n = await k.settings.reencryptLegacyGlobalValues();
  for (const row of await k.legacySecrets.legacyFactorSecrets(o.all)) {
    const fresh = rekey(row.v, secondFactorContext(row.uid));
    if (fresh) n += await k.legacySecrets.replaceFactorSecret(row.uid, row.v, fresh);
  }
  return n;
}
