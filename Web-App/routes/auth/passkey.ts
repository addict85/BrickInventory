/** Managing passkeys in the own account; logging in with them happens in routes/auth.ts. */
import { accessGuards } from '../../src/account/http/inbox';
import { signedInUserId } from '../../src/account/http/login';
import { requireStepUp } from '../../src/account/http/stepUp';
import { contractRouter } from '../../src/http/contractRouter';
import { devicesNameValid } from '../../src/account';
import { relyingParty } from '../../src/factors';
import type { Services } from '../../src/services';
import { failDomain } from '../../src/infra/errorTexts';

const NAME_MAX = 60;
const passkeyName = (raw: unknown) =>
  typeof raw === 'string' && raw.trim() ? Array.from(raw.trim()).slice(0, NAME_MAX).join('') : 'Passkey';

export function buildPasskeyRouter(d: Pick<Services, 'account' | 'factors' | 'config'>) {
  const router = contractRouter('/api/v2/auth', accessGuards(d.account));

  router.endpoint('GET /api/v2/auth/passkeys', async req => {
    const uid = signedInUserId(req);
    return {
      available: !!relyingParty(d.config.appBaseUrl),
      passkeys: await d.factors.accountPasskeys(uid),
      ...(await d.account.passkeyOnlyState(uid)),
    };
  });

  router.endpoint('PUT /api/v2/auth/passkey-only', async (req, res) => {
    const uid = signedInUserId(req);
    await requireStepUp(d.account, req, res);
    await d.account.setPasskeyOnly(uid, req.input.enabled);
    d.account.hintInBackground(uid, req.input.enabled ? 'passkey_only_enabled' : 'passkey_only_disabled');
    return await d.account.passkeyOnlyState(uid);
  });

  // Session or app alike: a passkey is a lasting login, so it takes the step-up every time, and a
  // token alone (stolen, without password or code) cannot mint one. The app registers through
  // Android's Credential Manager; its origin is the enrolled certificate (androidOrigins).
  router.endpoint('POST /api/v2/auth/passkey/register/options', async (req, res) => {
    const uid = signedInUserId(req);
    // A passkey is a login of its own that survives "end other sessions": always a fresh proof.
    await requireStepUp(d.account, req, res);
    const account = await d.account.accountSummary(uid);
    const options = await d.factors.registrationOptions(uid, account?.username ?? String(uid));
    if (!options) failDomain('unavailable', 'passkey_without_domain');
    return { options };
  });

  router.endpoint('POST /api/v2/auth/passkey/register', async req => {
    if (!devicesNameValid(req.input.name)) failDomain('invalid', 'device_name_invalid');
    const fresh = await d.factors.verifyRegistration(
      signedInUserId(req),
      req.input.response,
      passkeyName(req.input.name),
    );
    if (!fresh) failDomain('invalid', 'passkey_invalid');
    d.account.hintInBackground(signedInUserId(req), 'passkey_added', fresh.name);
    return { passkey: fresh };
  });

  router.endpoint('DELETE /api/v2/auth/passkeys/:id', async (req, res) => {
    const uid = signedInUserId(req);
    await requireStepUp(d.account, req, res);
    const id = req.pathArgs.id;
    return { deleted: (await d.factors.deletePasskey(uid, id)) ? 1 : 0 };
  });
  return router;
}
