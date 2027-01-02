/** Status of the initial setup for the login page: without an account it shows what's still missing, and explains
 * installing the root certificate. Until setup is complete these are only flags — no names, addresses or keys.
 * Afterwards the page only ever answers "done" and names the certificate, which is public under /ca.crt anyway. */
import { Degradations } from '../infra/result';
import { provenLeaf } from '../infra/ownLeaf';
import { tlsState } from '../infra/tlsRoot';
import type { ProfileContext } from './context';

type StepId = 'database' | 'base_url' | 'https' | 'ca' | 'tls_proof' | 'account' | 'source';
interface StepState {
  id: StepId;
  ok: boolean;
  required: boolean;
}

export interface SetupStatusResponse {
  done: boolean;
  configured: boolean;
  steps: StepState[];
  ca: { existing: boolean; fp_hex?: string; valid_until?: string; download: string };
  base_url: string | null;
  https: boolean;
  degraded?: string[];
}

/** The page is public and costs about ten queries per call (decryption, account count):
 * only the first call in a window computes it, even with concurrent ones. */
const CACHE_MS = 5000;
type Cached = Map<boolean, { until: number; response: Promise<SetupStatusResponse> }>;
const cached = (k: ProfileContext) =>
  k.compartments.slot<Cached>('einrichtungStand', () => {
    const m: Cached = new Map();
    k.settings.onGlobalChange(() => m.clear());
    return m;
  });

/** A failed check reads "missing", `degraded` names the part. Without admin, base URL and initial
 * password stay out; both answers are cached apart. */
export function setupStatus(k: ProfileContext, { isAdmin = false } = {}): Promise<SetupStatusResponse> {
  const now = k.clock.now();
  const _cached = cached(k);
  const old = _cached.get(isAdmin);
  if (old && old.until > now) return old.response;
  const response = compute(k, isAdmin);
  _cached.set(isAdmin, { until: now + CACHE_MS, response });
  response.catch(() => {
    if (_cached.get(isAdmin)?.response === response) _cached.delete(isAdmin);
  });
  return response;
}

async function compute(k: ProfileContext, isAdmin: boolean): Promise<SetupStatusResponse> {
  const config = k.config;
  const ca = await tlsState(config.caCertificate);
  const base = {
    ca: {
      existing: !!ca,
      ...(ca ? { fp_hex: ca.fp_hex, cert_sha256: ca.cert_sha256, valid_until: ca.valid_until } : {}),
      download: '/ca.crt',
    },
    base_url: isAdmin ? config.appBaseUrl : null,
    https: config.behindTls,
  };

  // What couldn't be read reads "missing" and goes into `degraded`; only the
  // database row is itself the probe.
  const degradations = new Degradations();
  const done = !!(await degradations.orElse('setup-done', k.settings.globalValue('einrichtung_erledigt'), null));
  // Once setup is done, decrypting the keys is no longer needed.
  if (done) return { ...base, done: true, configured: true, steps: [] };

  // BrickLink only counts with all four values, as the settings page requires them.
  const has = async (key: string) => !!(await degradations.orElse('source', k.settings.globalValue(key), null));
  const rebrickable = await has('rebrickable_api_key');
  const bricklink = (
    await Promise.all(
      ['bricklink_consumer_key', 'bricklink_consumer_secret', 'bricklink_token', 'bricklink_token_secret'].map(has),
    )
  ).every(Boolean);

  const steps: StepState[] = [];
  const database = await k.db.databaseResponds();
  steps.push({ id: 'database', ok: database, required: true });
  steps.push({ id: 'base_url', ok: !!config.appBaseUrl, required: true });
  steps.push({ id: 'https', ok: config.behindTls, required: false });
  // A reverse proxy with a public certificate needs no root of its own; only a named file that is not there is missing.
  if (config.caCertificate) steps.push({ id: 'ca', ok: !!ca, required: true });
  // Under a public CA the app remembers the server's own key. Without the proof every device of every account asks
  // about each renewed certificate; `off` is the operator's answer to that (a tunnel or a CDN in front).
  if (config.behindTls && !config.caCertificate && !config.tlsProofOff)
    steps.push({
      id: 'tls_proof',
      ok: config.tlsNextSpki.length > 0 || (await provenLeaf(config)) !== null,
      required: false,
    });
  const account = await degradations.orElse('accounts', k.account.accountConfigured(isAdmin), false);
  steps.push({ id: 'account', ok: account, required: true });
  steps.push({ id: 'source', ok: rebrickable, required: true });

  return { ...base, done: false, configured: rebrickable || bricklink, steps: steps, ...degradations.detail() };
}
