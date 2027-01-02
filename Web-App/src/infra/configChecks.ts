/** Database connection settings and the startup bans. Apart from the typed AppConfig:
 * these read process.env directly, because scripts and the worker need them before (or without) it. */
import path from 'node:path';
import { roleSettings } from './databaseRoles';
import { containerGateway, proxyTrust, trustsGateway } from './proxyTrust';
import {
  REQUEST_PROOF_DEFAULT_DAY,
  developmentEnvironment,
  flag,
  readVariable,
  secretsFromFiles,
  withRenamedVariables,
} from './configEnvironment';

/** The example password from compose.yaml; it is in every public clone. */
const STANDARD_DB_PASSWORD = 'brickinventory_secret';

/** The same for server, worker and scripts: own defaults connected to a different database
 * outside of Docker. */
export function databaseConnection(env: NodeJS.ProcessEnv = process.env) {
  secretsFromFiles(env);
  if (env.DATABASE_URL) return { connectionString: env.DATABASE_URL };
  return {
    host: env.PGHOST || 'postgres',
    port: parseInt(env.PGPORT || '5432', 10),
    user: env.PGUSER || 'brickinventory',
    password: env.PGPASSWORD || STANDARD_DB_PASSWORD,
    database: env.PGDATABASE || 'brickinventory',
  };
}

/** The system role (BYPASSRLS) for work across account boundaries, otherwise null: with
 * a single role that owns the tables, row security does not apply. */
export function systemConnection(env: NodeJS.ProcessEnv = process.env, kind = 'PGSYSTEM') {
  secretsFromFiles(env);
  const user = env[`${kind}_USER`]?.trim();
  if (!user) return null;
  const password = env[`${kind}_PASSWORD`] ?? '';
  const basis = databaseConnection(env);
  if (!('connectionString' in basis)) return { ...basis, user, password };
  const u = new URL(basis.connectionString);
  u.username = encodeURIComponent(user);
  u.password = encodeURIComponent(password);
  return { connectionString: u.toString() };
}

export const systemWebConnection = (env: NodeJS.ProcessEnv = process.env) => systemConnection(env, 'PGSYSTEM_WEB');

/** What the one-off services db-roles and db-grants work with; they run without the rest of the configuration. */
export const ownRoleSettings = () => roleSettings(process.env);

/** A startup prohibition in production. */
function standardPasswordInUse(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = databaseConnection(env);
  if (!('connectionString' in v)) return v.password === STANDARD_DB_PASSWORD;
  try {
    return decodeURIComponent(new URL(v.connectionString).password) === STANDARD_DB_PASSWORD;
  } catch {
    return false;
  }
}

/** A publicly known database password or a TRUST_PROXY that lets clients
 * state their address themselves should stand out on deploy. `dataDir`: the data volume, which must not
 * hold the data key (server.ts passes DATA_DIR). */
export function startBans(
  raw: NodeJS.ProcessEnv = process.env,
  dataDir?: string,
  gateway = containerGateway(),
): string[] {
  const env = withRenamedVariables(raw);
  if (developmentEnvironment(env)) return [];
  const reasons: string[] = [];
  if (standardPasswordInUse(env))
    reasons.push(
      '[database] The database uses the example password "brickinventory_secret" from compose.yaml — ' +
        "start refused. Set your own: in psql `ALTER USER brickinventory PASSWORD '…';` and the same " +
        'value as DB_PASSWORD in .env (see docs/ops/UPGRADE.md).',
    );
  try {
    proxyTrust(env.TRUST_PROXY, env.PROXY_NETWORK_CONFIRMED?.trim() === '1');
  } catch (e) {
    reasons.push(`[proxy] ${(e as Error).message} Start refused.`);
  }
  // Without the address the host filter knows no name and accepts only IP addresses; whoever wants that says so.
  if (
    !env.APP_BASE_URL?.trim() &&
    env.ROLE?.trim().toLowerCase() !== 'jobs' &&
    env.APP_BASE_URL_MISSING_OK?.trim() !== '1'
  )
    reasons.push(
      '[start] APP_BASE_URL is missing in operation: the host filter would accept only IP addresses — start refused. ' +
        'Set it in .env (README.md); only deliberately without: APP_BASE_URL_MISSING_OK=1 (docs/ops/UPGRADE.md).',
    );
  // A combined process answers requests while holding the jobs and system database roles, so a request bug
  // reaches every account's rows. Refused unless confirmed: a bare image or `npm start` without ROLE must not
  // fall into it unnoticed. Development (`npm run dev`) is exempt above.
  if (combinedRole(env) && env.ROLE_COMBINED_CONFIRMED?.trim() !== '1')
    reasons.push(
      '[start] ROLE=both (also the default without ROLE): one process would answer requests and hold the jobs ' +
        'and system database roles — start refused. Set ROLE=web on the web service and ROLE=jobs on the jobs ' +
        'service (compose.yaml does), or ROLE_COMBINED_CONFIRMED=1 for a deliberate single process ' +
        '(docs/ops/UPGRADE.md).',
    );
  if (env.MAIL_CONSOLE_WITH_TOKEN?.trim() === '1')
    reasons.push(
      '[mail] MAIL_CONSOLE_WITH_TOKEN=1 writes reset and confirmation links with their token into the log — ' +
        'start refused in operation. Set it only on a development machine (NODE_ENV=development).',
    );
  // No confirmation: the step-up of final deletions is not an operator's choice any more.
  if (env.APP_DELETION_STEP_UP_FROM?.trim() === 'off')
    reasons.push(
      '[start] APP_DELETION_STEP_UP_FROM=off would let an app token delete for good without password, code or ' +
        'passkey — start refused. The setting is gone: remove the line from .env (docs/ops/UPGRADE.md#schutz-aus).',
    );
  const confirmed = confirmedSwitches(env);
  for (const p of switchedOff(env, dataDir, gateway))
    if (!confirmed.has(p.name))
      reasons.push(
        `${p.risk} Start refused in operation; to run like this on purpose, name ${p.name} in ` +
          'PROTECTION_OFF_CONFIRMED in .env (docs/ops/UPGRADE.md#schutz-aus).',
      );
  return reasons;
}

/** The switches PROTECTION_OFF_CONFIRMED names; the server logs them at every start, so the decision stays
 * visible. Empty outside operation, where nothing is refused either. */
export function confirmedExceptions(
  raw: NodeJS.ProcessEnv = process.env,
  dataDir?: string,
  gateway = containerGateway(),
): string[] {
  const env = withRenamedVariables(raw);
  if (developmentEnvironment(env)) return [];
  const confirmed = confirmedSwitches(env);
  return switchedOff(env, dataDir, gateway)
    .filter(p => confirmed.has(p.name))
    .map(p => `${p.risk} Confirmed in PROTECTION_OFF_CONFIRMED.`);
}

/** Variable names, separated by comma or space: each switch is confirmed on its own, so a second one
 * switched off later is refused again. */
function confirmedSwitches(env: NodeJS.ProcessEnv): Set<string> {
  return new Set(
    (env.PROTECTION_OFF_CONFIRMED ?? '')
      .split(/[\s,;]+/)
      .map(n => n.trim().toUpperCase())
      .filter(Boolean),
  );
}

/** Apps can deposit no request key at all, yet from the operator's day on every access needs one: each sign-in would
 * end after ten minutes. A warning, not a ban: a server used in the browser alone may want exactly this. */
export function appBindingHint(k: {
  androidCertificates: readonly string[];
  requestProofRequiredFrom: Date | null;
}): string | null {
  if (k.androidCertificates.length || !k.requestProofRequiredFrom) return null;
  return (
    '[start] the list of accepted app certificates is empty (PASSKEY_ANDROID_CERTIFICATES, PASSKEY_ANDROID_PACKAGE), ' +
    `but app requests must be signed (since or from ${k.requestProofRequiredFrom.toISOString().slice(0, 10)}): every ` +
    'app sign-in ends after ten minutes. Remove `only:` or name the certificate of your app (.env.example).'
  );
}

interface ProtectionOff {
  /** The variable PROTECTION_OFF_CONFIRMED has to name. */
  name: string;
  risk: string;
}

/** Below this a token can be guessed: /metrics counts no failed attempts, and behind the proxy everybody reaches it. */
const METRICS_TOKEN_MIN = 24;

/** Every setting that turns off a protection layer. A new one belongs here, never into a mere warning. */
function switchedOff(env: NodeJS.ProcessEnv, dataDir: string | undefined, gateway: string | null): ProtectionOff[] {
  const off: ProtectionOff[] = [];
  if (readVariable(env, 'COOKIE_SECURE', flag, null, []) === false)
    off.push({
      name: 'COOKIE_SECURE',
      risk:
        '[start] COOKIE_SECURE=0: the session cookie also travels over http, password and session readable on ' +
        'the network. Meant only for operation without TLS (README.md, “Without HTTPS”).',
    });
  if (env.HSTS_MAX_AGE?.trim() === '0')
    off.push({
      name: 'HSTS_MAX_AGE',
      risk:
        '[start] HSTS_MAX_AGE=0: browsers forget that the server speaks only HTTPS; an attacker on the network ' +
        'can redirect the first request to http. Meant only for dismantling HTTPS (README.md).',
    });
  if (trustsGateway(env.TRUST_PROXY, env.PROXY_NETWORK_CONFIRMED?.trim() === '1', gateway))
    off.push({
      name: 'TRUST_PROXY',
      risk:
        `[proxy] TRUST_PROXY names the Docker gateway ${gateway}: clients come in through it as well and could state ` +
        'any address, past the sign-in lock and the throttles. Put your reverse proxy into the network with the ' +
        'fixed address PROXY_IP (README.md, “Reverse proxy”).',
    });
  const metricsToken = env.METRICS_TOKEN?.trim();
  if (metricsToken && metricsToken.length < METRICS_TOKEN_MIN)
    off.push({
      name: 'METRICS_TOKEN',
      risk:
        `[start] METRICS_TOKEN has fewer than ${METRICS_TOKEN_MIN} characters: /metrics is reachable from outside and ` +
        'has no lock of its own against guessing. Use a random one (openssl rand -hex 24).',
    });
  // From that day an app access without a request key stops working; `off` keeps copied tokens alive.
  if (env.REQUEST_PROOF_REQUIRED_FROM?.trim() === 'off')
    off.push({
      name: 'REQUEST_PROOF_REQUIRED_FROM',
      risk:
        '[start] REQUEST_PROOF_REQUIRED_FROM=off: a copied app token without a request key keeps working until ' +
        `its fixed maximum age (TOKEN_MAX_DAYS). Remove \`off\` to demand it at once (default ${REQUEST_PROOF_DEFAULT_DAY}) ` +
        'or set a day (YYYY-MM-DD) (docs/SECURITY-DESIGN.md, .env.example).',
    });
  if (readVariable(env, 'REQUEST_KEY_WITHOUT_ATTESTATION', flag, false, []))
    off.push({
      name: 'REQUEST_KEY_WITHOUT_ATTESTATION',
      risk:
        '[start] REQUEST_KEY_WITHOUT_ATTESTATION=1: an app access may be bound to a key that Android does not vouch ' +
        'for, so malware on such a device can copy token and key together. Meant for devices with an unlocked ' +
        'bootloader or a foreign system (docs/SECURITY-DESIGN.md).',
    });
  if (env.REQUIRE_SECOND_FACTOR?.trim() === 'admins')
    off.push({
      name: 'REQUIRE_SECOND_FACTOR',
      risk:
        '[start] REQUIRE_SECOND_FACTOR=admins: ordinary accounts sign in with the password alone, so a leaked ' +
        'password opens the collection and the vouchers. Remove the line for the default (all).',
    });
  // compat: db-superuser-allowed-all
  if (readVariable(env, 'DB_SUPERUSER_ALLOWED', flag, false, []))
    off.push({
      name: 'DB_SUPERUSER_ALLOWED',
      risk:
        '[start] DB_SUPERUSER_ALLOWED=1 lifts three database start checks at once (superuser, row security ' +
        'bypass, assert_account in the web process). Set only the one you need: DB_ALLOW_SUPERUSER, ' +
        'DB_ALLOW_ROW_SECURITY_BYPASS or DB_ALLOW_WEB_ACCOUNT_ASSERT (UPGRADE.md#superuser-ausnahme).',
    });
  if (dbWithoutTls(env))
    off.push({
      name: 'PGSSLMODE',
      risk:
        '[database] The database is on another machine, but the connection checks no certificate: password ' +
        'and data cross the network unprotected. Set PGSSLMODE=verify-full (or sslmode=verify-full in ' +
        'DATABASE_URL), README.md “External database”.',
    });
  const keyInData = dataDir ? keyFilesIn(env, dataDir) : [];
  if (keyInData.length)
    off.push({
      name: 'DATA_KEY_FILE',
      risk:
        `[secret] DATA_KEY_FILE: ${keyInData.join(', ')} lies in the data volume: every backup of data/ carries the key next to ` +
        'what it locks. Keep it as the Docker secret data_key (docs/ops/UPGRADE.md#datenschluessel-secret).',
    });
  return off;
}

/** The configured key files that resolve into `dataDir`. */
function keyFilesIn(env: NodeJS.ProcessEnv, dataDir: string): string[] {
  const root = path.resolve(dataDir);
  return [env.DATA_KEY_FILE, env.DATA_KEY_ALT_FILE]
    .map(f => f?.trim())
    .filter((f): f is string => !!f && path.resolve(f).startsWith(root + path.sep));
}

// The placeholders from compose.yaml/README are public: with them anyone could sign sessions.
const PLACEHOLDER_SECRETS = [
  'change-me-to-a-long-random-string',
  'hier-langen-zufalls-string-eintragen',
  'brickinventory-manager-dev-secret',
];

/** The session secret of a web process, or why the start is refused. The development secret only with an
 * explicit NODE_ENV=development/test; without NODE_ENV the rules of operation apply. */
export function sessionSecretRule(k: {
  sessionSecret?: string | undefined;
  development: boolean;
  production: boolean;
}): { secret: string } | { refused: string } {
  const assigned = k.sessionSecret?.trim();
  if (k.development) return { secret: assigned || 'brickinventory-manager-dev-secret' };
  const refused = !assigned
    ? 'SESSION_SECRET is not set — start refused. Set it in compose.yaml/ENV' +
      (k.production ? '.' : ', or NODE_ENV=development for development.')
    : PLACEHOLDER_SECRETS.includes(assigned)
      ? 'SESSION_SECRET still has the example value from compose.yaml — start refused. Enter a random value of your own, e.g. `openssl rand -base64 48`.'
      : assigned.length < 32
        ? 'SESSION_SECRET is too short (at least 32 characters are needed) — start refused.'
        : null;
  return refused ? { refused } : { secret: k.sessionSecret ?? '' };
}

/** Without ROLE the process would take both roles (config.ts); 'beides' is the old spelling. */
function combinedRole(env: NodeJS.ProcessEnv): boolean {
  const role = env.ROLE?.trim().toLowerCase() || 'both';
  // compat: role-beides
  return role === 'both' || role === 'beides';
}

/** Plaintext only on the same machine: loopback, socket or a name without a dot.
 * Docker assigns those for services and containers in its own network (`postgres`,
 * `db-brickinventory`); a machine on the LAN usually has a name with a domain. */
function dbWithoutTls(env: NodeJS.ProcessEnv): boolean {
  let host = env.PGHOST?.trim() || 'postgres',
    mode = env.PGSSLMODE?.trim() || '';
  if (env.DATABASE_URL) {
    try {
      const u = new URL(env.DATABASE_URL);
      host = u.hostname.replace(/^\[|\]$/g, '') || 'localhost';
      mode = u.searchParams.get('sslmode') || mode;
    } catch {
      return false;
    }
  }
  const local = ['127.0.0.1', '::1'].includes(host) || host.startsWith('/') || /^[a-z0-9_-]+$/i.test(host);
  return !local && !/^verify-(ca|full)$/.test(mode);
}
