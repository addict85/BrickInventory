/** Database connection settings and the startup bans and warnings. Apart from the typed AppConfig:
 * these read process.env directly, because scripts and the worker need them before (or without) it. */
import { proxyTrust } from './proxyTrust';
import {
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
 * state their address themselves should stand out on deploy. */
export function startBans(raw: NodeJS.ProcessEnv = process.env): string[] {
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
  // Opt-in, because own compose files without ROLE start with the image's ROLE=both and must keep starting:
  // whoever sets STRICT_ROLE wants the combined process refused instead of only warned about.
  if (env.STRICT_ROLE?.trim() === '1' && combinedRole(env) && env.ROLE_COMBINED_CONFIRMED?.trim() !== '1')
    reasons.push(
      '[start] STRICT_ROLE=1 and ROLE=both: one process would answer requests and hold the jobs and system ' +
        'database roles — start refused. Set ROLE: web on the web service and ROLE: jobs on the jobs service ' +
        '(compose.yaml does), or ROLE_COMBINED_CONFIRMED=1 for a deliberate single process.',
    );
  if (env.MAIL_CONSOLE_WITH_TOKEN?.trim() === '1')
    reasons.push(
      '[mail] MAIL_CONSOLE_WITH_TOKEN=1 writes reset and confirmation links with their token into the log — ' +
        'start refused in operation. Set it only on a development machine (NODE_ENV=development).',
    );
  return reasons;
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

/** Allowed, but loud: switches that turn off a protection layer in production. */
export function startWarnings(raw: NodeJS.ProcessEnv = process.env): string[] {
  const env = withRenamedVariables(raw);
  if (developmentEnvironment(env)) return [];
  const w: string[] = [];
  if (readVariable(env, 'COOKIE_SECURE', flag, null, []) === false)
    w.push(
      '[start] COOKIE_SECURE=0: the session cookie also travels over http, password and session readable on the ' +
        'network. Meant only for operation without TLS (README.md, “Ohne HTTPS”).',
    );
  if (env.HSTS_MAX_AGE?.trim() === '0')
    w.push(
      '[start] HSTS_MAX_AGE=0: browsers forget that the server speaks only HTTPS; an attacker on the network ' +
        'can redirect the first request to http. Meant only for dismantling HTTPS (README.md).',
    );
  // Not a ban: `npm start` and own compose files without ROLE take the image's ROLE=both, and a refused
  // start would break those installs; nothing inside the container tells them from a bare `docker run`.
  if (combinedRole(env) && env.ROLE_COMBINED_CONFIRMED?.trim() !== '1')
    w.push(
      '[start] ROLE=both: this process answers requests and also holds the jobs and system database roles, so ' +
        'code run through a request reaches the rows of every account. With your own compose file set ROLE: web ' +
        'on the web service and ROLE: jobs on the jobs service, as compose.yaml does; for a deliberate single ' +
        'process set ROLE_COMBINED_CONFIRMED=1 (README.md “Web- und Job-Prozess”).',
    );
  // Opt-in on purpose: from that day an app access without a request key (device without key
  // attestation, token made in the web app) stops working. Said at every start so it is a decision.
  const proofFrom = env.REQUEST_PROOF_REQUIRED_FROM?.trim() ?? '';
  if (proofFrom === '' || proofFrom === 'off')
    w.push(
      '[start] REQUEST_PROOF_REQUIRED_FROM is not set: a copied app token without a request key keeps working ' +
        'until its fixed maximum age (TOKEN_MAX_DAYS). Set a day (YYYY-MM-DD) once every app in use signs its ' +
        'requests; from then such tokens get 401 request_proof_required (docs/SICHERHEIT.md, .env.example).',
    );
  if (env.APP_DELETION_STEP_UP_FROM?.trim() === 'off')
    w.push(
      '[start] APP_DELETION_STEP_UP_FROM=off: an app token empties the trash and clears the collection without ' +
        'password, code or passkey. Remove the setting for the default day or set a day (YYYY-MM-DD).',
    );
  if (dbWithoutTls(env))
    w.push(
      '[database] The database is on another machine, but the connection checks no certificate: ' +
        'password and data cross the network unprotected. Set PGSSLMODE=verify-full (or sslmode=verify-full ' +
        'in DATABASE_URL), README.md “Externe Datenbank”.',
    );
  return w;
}

/** Without ROLE the process takes both roles (config.ts); 'beides' is the old spelling. */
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
