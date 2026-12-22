/** THE one place that turns process.env into the typed AppConfig: an invalid value is a
 * startup error with name and reason, instead of silently falling back to a default.
 * Names and value shapes: configEnvironment.ts; the list with explanations: .env.example. */
import { z } from 'zod';
import { processWide } from './processWide';
import { log } from './log';
import {
  type Environment,
  REQUEST_PROOF_DEFAULT_DAY,
  developmentEnvironment,
  flag,
  integerIn,
  positive,
  httpsAddress,
  readVariable,
  renamedInUse,
  secretsFromFiles,
  withRenamedVariables,
} from './configEnvironment';

export { secretsFromFiles } from './configEnvironment';
export {
  databaseConnection,
  sessionSecretRule,
  startBans,
  startWarnings,
  systemConnection,
  systemWebConnection,
} from './configChecks';

export interface AppConfig {
  production: boolean;
  nodeEnv: string;
  /** Only explicitly development or test: without NODE_ENV the production rules apply. */
  development: boolean;
  /** Everything except development/test: even without NODE_ENV the production prohibitions apply. */
  operation: boolean;
  /** Three separate ways out of the database start checks in production (UPGRADE.md#superuser-ausnahme):
   * connecting as superuser, a runtime role that escapes row security, a web process that may assert_account. */
  dbAllowSuperuser: boolean;
  dbAllowRowSecurityBypass: boolean;
  dbAllowWebAccountAssert: boolean;
  /** Lets the jobs process run its system frame as a role that lifts row security (BYPASSRLS). */
  dbAllowJobsSystemBypass: boolean;
  /** DB_SUPERUSER_ALLOWED=1 still opens all three; startup warns about it. */
  dbAllowAllLegacy: boolean;
  port: number;
  hstsMaxAge: number;
  /** Off by default: other hosts under the same name may still speak plain http. */
  hstsIncludeSubdomains: boolean;
  /** Ask for the browsers' preload list (hstspreload.org); needs includeSubDomains and a year. */
  hstsPreload: boolean;
  /** Without one, /metrics answers only to a loopback client that did not come through a proxy. */
  metricsToken: string | undefined;
  /** Only the jobs-only process opens it, for /metrics alone; null: none. */
  metricsPort: number | null;
  trustProxy: string | undefined;
  /** A network spanning more than eight addresses in TRUST_PROXY is intended (src/infra/proxyTrust.ts). */
  proxyNetworkConfirmed: boolean;
  sessionSecret: string | undefined;
  /** null: according to NODE_ENV (secure only in production). */
  cookieSecure: boolean | null;
  sessionIdleMin: number;
  sessionMaxHours: number;
  /** An open admin session is worth more: shorter, at most the general deadlines. */
  sessionAdminIdleMin: number;
  sessionAdminMaxHours: number;
  tokenIdleDays: number;
  /** Upper bound of a device access from login on; the swap inherits it, then the app signs in again. */
  tokenMaxDays: number;
  /** The same for a token minted in the browser (POST /auth/token-create): it carries no request key. */
  webTokenMaxDays: number;
  role: Role;
  /** Who must set up a code generator before anything else works (openFactorRequired). */
  requireSecondFactor: 'admins' | 'all';
  /** For a hint at startup. */
  deprecated: string[];
  /** Old variable names still in use (`ALT → NEU`), for a warning at startup. */
  renamed: string[];
  pgPoolMax: number | null;
  pgStmtMs: number;
  adminPassword: string;
  appBaseUrl: string | null;
  /** Where the running code is published (AGPL section 13); a modified fork points to its own. */
  sourceUrl: string;
  /** The offline start of the installed app (/sw.js); false serves a worker that removes itself. */
  serviceWorker: boolean;
  appRoot: string | null;
  appVersion: string | null;
  dataKey: string;
  /** Path of the key file; null: <APP_ROOT>/keys/data-key. */
  dataKeyFile: string | null;
  /** The operator's word that the data key is lost for good: the start may then create a new one. */
  dataKeyCreate: boolean;
  /** The previous key during a rotation (DATA_KEY_ALT or the file). */
  dataKeyOld: string;
  dataKeyOldFile: string | null;
  entryTimeZone: string;
  priceHistoryDays: number;
  uploadQuotaMb: number;
  uploadTotalMb: number;
  mailConsoleWithToken: boolean;
  imageUserAgent: string | null;
  imageCacheMaxMb: number;
  imageFetchesPerMinute: number;
  csvRowDeadlineMs: number;
  barcodeBudgetMs: number;
  jobParallel: number;
  /** null: according to cores and cgroup quota (src/account/credentials/hashLimit.ts). */
  bcryptWorker: number | null;
  jobDeadlineSec: number;
  /** PEM; null: no own CA. */
  caCertificate: string | null;
  behindTls: boolean;
  /** Only in tests: check responses against the API contract (src/http/contractRouter.ts). */
  checkContract: boolean;
  /** Name the statement count of each API response in X-Query-Count (src/http/queryTally.ts); on in tests. */
  queryBudget: boolean;
  /** Share of responses (0–1) checked against the contract in operation; a deviation is only
   * logged and counted (contract_response_mismatch_total), the response stays as it is. */
  contractSampleRate: number;
  /** SPKI SHA-256 (Base64) of the next TLS keys; the Android app accepts them silently once announced. */
  tlsNextSpki: string[];
  /** SHA-256 of the app's signing certificates, 64 hex characters in upper case. */
  androidCertificates: string[];
  androidPackage: string;
  /** PEM instead of the Google roots; only in development and test (src/devices/attestation). */
  attestationRoots: string | null;
  /** Until then, device keys registered before the attestation apply (UPGRADE.md). */
  deviceKeyLegacyUntil: Date;
  /** From this day an app token family without a request key is refused once its deposit window has passed
   * (src/devices/requestProof.ts); null (`off`) keeps unbound families working. Without a value:
   * REQUEST_PROOF_DEFAULT_DAY, except under NODE_ENV=test. */
  requestProofRequiredFrom: Date | null;
  /** From this day app tokens, too, need the step-up to empty the trash or clear the collection
   * (routes/api/trash.ts); null (`off`) leaves them with the login. */
  appDeletionStepUpFrom: Date | null;
  /** Google's revocation list may be at most this old; if older, the server accepts no key. */
  attestationRevocationDays: number;
  attestationPatchAtLeast: number | null;
}

export type Role = 'web' | 'jobs' | 'both';

/** Other modules name it too; maximum duration one week like the browser token. */
/** The published code of this project; SOURCE_URL replaces it for a modified fork. */
const DEFAULT_SOURCE_URL = 'https://github.com/addict85/BrickInventory';

export const DEFAULT = {
  sessionIdleMin: 240,
  sessionMaxHours: 168,
  sessionAdminIdleMin: 30,
  sessionAdminMaxHours: 12,
  jobParallel: 4,
  jobDeadlineSec: 300,
} as const;

/** The message names every invalid variable. */
export class ConfigError extends Error {
  constructor(readonly error: string[]) {
    super(`Invalid configuration:\n  - ${error.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

/** No longer read: still set in an .env or an own compose file, startup names them instead of ignoring them.
 * The pool timings became constants in db/database.ts (1.0.0); no installation had a reason to tune them. */
// compat: stale-variables
const STALE = ['WEB_WORKERS', 'PG_POOL_MIN', 'PG_IDLE_MS', 'PG_CONN_MS', 'PG_IDLE_TX_MS', 'PG_LOCK_MS'] as const;

const percent = z
  .string()
  .transform(Number)
  .refine(n => Number.isFinite(n) && n >= 0 && n <= 100, 'is not a percentage from 0 to 100');

/** 'beides' is the value from before the English names; it still means both. */
const role = z
  .string()
  .transform(v => v.toLowerCase())
  // compat: role-beides
  .transform(v => (v === 'beides' ? 'both' : v))
  .pipe(z.enum(['web', 'jobs', 'both'], 'is neither web nor jobs nor both'));

const secondFactorScope = z
  .string()
  .transform(v => v.toLowerCase())
  .pipe(z.enum(['admins', 'all'], 'is neither admins nor all'));

const fingerprint = (f: string) => f.replace(/:/g, '').toUpperCase();
/** Every signing key (own, Play App Signing, debug) yields a different hash; which version a
 * server's users have is only known by its operator. Empty: no passkey response from an app. */
const androidCertificates = z
  .string()
  .transform(raw => raw.split(/[\s,;]+/).filter(Boolean))
  .superRefine((list, c) => {
    const wrong = list.filter(f => !/^[0-9A-F]{64}$/.test(fingerprint(f)));
    if (wrong.length)
      c.addIssue({ code: 'custom', message: `${wrong.join(', ')} is not a SHA-256 fingerprint (64 hex characters)` });
  })
  .transform(list => [...new Set(list.map(fingerprint))]);

/** At most four keys: the next one and a reserve; the app ignores a longer header as a whole. */
const spkiList = z
  .string()
  .transform(raw => [...new Set(raw.split(/[\s,;]+/).filter(Boolean))])
  .superRefine((list, c) => {
    const wrong = list.filter(v => !/^[A-Za-z0-9+/]{43}=$/.test(v) || Buffer.from(v, 'base64').length !== 32);
    if (wrong.length)
      c.addIssue({ code: 'custom', message: `${wrong.join(', ')} is not an SPKI SHA-256 in Base64 (44 characters)` });
    if (list.length > 4) c.addIssue({ code: 'custom', message: 'at most 4 keys' });
  });

const packageName = z.string().regex(/^[a-zA-Z]\w*(\.[a-zA-Z]\w*)+$/, 'is not a package name');
const patchMonth = z
  .string()
  .regex(/^20\d\d(0[1-9]|1[0-2])$/, 'is not a month YYYYMM')
  .transform(Number);
const httpAddress = z
  .string()
  .transform(v => v.replace(/\/+$/, ''))
  .refine(v => /^https?:\/\/[^/\s]+/i.test(v), 'is not an http(s) address');
/** A data key is 32 bytes as base64; anything else is reported, not shortened. */
const dataKey = (hint: string) =>
  z.string().refine(v => Buffer.from(v, 'base64').length === 32, `must be 32 bytes as base64 (${hint})`);

const LEGACY_KEY_CUTOFF_DATE = '2027-02-01';
const LEGACY_CUTOFF = new Date(`${LEGACY_KEY_CUTOFF_DATE}T00:00:00Z`);
/** Only earlier, never later: a date in the distant future would let unattested keys apply permanently. */
const legacyKeyUntil = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'is not a date YYYY-MM-DD')
  .transform(v => new Date(`${v}T00:00:00Z`))
  .refine(d => !Number.isNaN(d.getTime()), 'is not a date YYYY-MM-DD')
  .refine(
    d => d.getTime() <= LEGACY_CUTOFF.getTime(),
    `is after ${LEGACY_KEY_CUTOFF_DATE}; only an earlier date is allowed`,
  );

/** Any day, past or future: the operator picks when released apps without request signing have to re-pair. */
const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'is not a date YYYY-MM-DD')
  .transform(v => new Date(`${v}T00:00:00Z`))
  .refine(d => !Number.isNaN(d.getTime()), 'is not a date YYYY-MM-DD');

/** A day, or `off` for a deliberate "never" that startWarnings() reports. */
const dayOrOff = z.union([z.literal('off').transform(() => null), isoDay]);
/** Apps up to android-v2026.12.10.3 cannot answer the step-up of a mass deletion; by then they are updated. */
const APP_DELETION_STEP_UP_DEFAULT = new Date('2027-03-01T00:00:00Z');

/** Safe enough to be inserted into a connection option. */
function timeZoneValid(name: string): boolean {
  if (!/^[A-Za-z0-9_+\-/]+$/.test(name)) return false;
  try {
    new Intl.DateTimeFormat('de', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** If set explicitly, the zone must be correct; TZ and the process zone are only
 * a fallback and fall back to UTC for a foreign value. */
function zoneFrom(env: Environment, error: string[]): string {
  const known = z.string().refine(timeZoneValid, 'is not a known time zone');
  const explicit = readVariable(env, 'ACQUISITION_TIME_ZONE', known, '', error);
  const zone = explicit || env.TZ?.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  return timeZoneValid(zone) ? zone : 'UTC';
}

/** Every account by default; the test runs sign in hundreds of accounts without a factor, and the requirement
 * itself is tested with an explicit value (test/account/admin-second-factor-db.test.js). */
const factorDefault = (nodeEnv: string): 'admins' | 'all' => (nodeEnv === 'test' ? 'admins' : 'all');

/** The preload list rejects a header without both; a partial header would look submitted but not be. */
function checkHstsPreload(k: AppConfig, f: string[]): void {
  if (k.hstsPreload && (!k.hstsIncludeSubdomains || k.hstsMaxAge < 31_536_000))
    f.push('HSTS_PRELOAD=1 needs HSTS_INCLUDE_SUBDOMAINS=1 and HSTS_MAX_AGE of at least 31536000');
}

export function loadConfig(raw: Environment = process.env): AppConfig {
  // Files first and on `raw` itself: X_FILE leaves the caller's environment, so a second
  // call (or a later reader of process.env) does not see both X and X_FILE.
  const f: string[] = secretsFromFiles(raw);
  const env = withRenamedVariables(raw);
  const nodeEnv = env.NODE_ENV?.trim() || 'development';
  const development = developmentEnvironment(env);
  const int = (name: string, fallback: number, min: number, max: number) =>
    readVariable(env, name, integerIn(min, max), fallback, f);
  const optionalInt = (name: string, min: number, max: number) => readVariable(env, name, integerIn(min, max), null, f);
  const text = (name: string) => env[name]?.trim() || null;
  const basis = readVariable(env, 'APP_BASE_URL', httpAddress, null, f);
  // An own root would open the step guard to every key it signs: only where NODE_ENV says development or test.
  const attestationRoots = text('ATTESTATION_ROOTS');
  if (attestationRoots && !development) f.push('ATTESTATION_ROOTS applies only with NODE_ENV=development or test');

  // compat: db-superuser-allowed-all
  const allowAll = readVariable(env, 'DB_SUPERUSER_ALLOWED', flag, false, f);
  const k: AppConfig = {
    production: nodeEnv === 'production',
    nodeEnv,
    development,
    operation: !development,
    dbAllowSuperuser: readVariable(env, 'DB_ALLOW_SUPERUSER', flag, allowAll, f),
    dbAllowRowSecurityBypass: readVariable(env, 'DB_ALLOW_ROW_SECURITY_BYPASS', flag, allowAll, f),
    dbAllowWebAccountAssert: readVariable(env, 'DB_ALLOW_WEB_ACCOUNT_ASSERT', flag, allowAll, f),
    dbAllowJobsSystemBypass: readVariable(env, 'DB_ALLOW_JOBS_SYSTEM_BYPASS', flag, false, f),
    dbAllowAllLegacy: allowAll,
    port: int('PORT', 3000, 1, 65535),
    hstsMaxAge: int('HSTS_MAX_AGE', 31_536_000, 0, 2 ** 31 - 1),
    hstsIncludeSubdomains: readVariable(env, 'HSTS_INCLUDE_SUBDOMAINS', flag, false, f),
    hstsPreload: readVariable(env, 'HSTS_PRELOAD', flag, false, f),
    metricsToken: text('METRICS_TOKEN') ?? undefined,
    metricsPort: optionalInt('METRICS_PORT', 1, 65535),
    trustProxy: env.TRUST_PROXY,
    proxyNetworkConfirmed: readVariable(env, 'PROXY_NETWORK_CONFIRMED', flag, false, f),
    sessionSecret: env.SESSION_SECRET || undefined,
    cookieSecure: readVariable(env, 'COOKIE_SECURE', flag, null, f),
    // Deadlines of the browser session; for admins separate, shorter ones (src/account/session/sessionDeadline.ts).
    sessionIdleMin: int('SESSION_IDLE_MINUTES', DEFAULT.sessionIdleMin, 1, 525_600),
    sessionMaxHours: int('SESSION_MAX_HOURS', DEFAULT.sessionMaxHours, 1, 87_600),
    sessionAdminIdleMin: int('SESSION_ADMIN_IDLE_MINUTES', DEFAULT.sessionAdminIdleMin, 1, 525_600),
    sessionAdminMaxHours: int('SESSION_ADMIN_MAX_HOURS', DEFAULT.sessionAdminMaxHours, 1, 87_600),
    tokenIdleDays: int('TOKEN_IDLE_DAYS', 90, 1, 36_500),
    tokenMaxDays: int('TOKEN_MAX_DAYS', 90, 1, 365),
    webTokenMaxDays: int('WEB_TOKEN_MAX_DAYS', 30, 1, 365),
    role: readVariable(env, 'ROLE', role, 'both', f),
    requireSecondFactor: readVariable(env, 'REQUIRE_SECOND_FACTOR', secondFactorScope, factorDefault(nodeEnv), f),
    deprecated: STALE.filter(n => env[n]?.trim()),
    renamed: renamedInUse(raw),
    pgPoolMax: optionalInt('PG_POOL_MAX', 1, 1000),
    pgStmtMs: int('PG_STMT_MS', 30_000, 0, 86_400_000),
    adminPassword: env.ADMIN_PASSWORD || '',
    appBaseUrl: basis,
    sourceUrl: readVariable(env, 'SOURCE_URL', httpsAddress, DEFAULT_SOURCE_URL, f),
    serviceWorker: readVariable(env, 'SERVICE_WORKER', flag, true, f),
    appRoot: text('APP_ROOT'),
    appVersion: text('APP_VERSION'),
    dataKey: readVariable(env, 'DATA_KEY', dataKey('openssl rand -base64 32'), '', f),
    dataKeyFile: text('DATA_KEY_FILE'),
    dataKeyCreate: readVariable(env, 'DATA_KEY_CREATE', flag, false, f),
    dataKeyOld: readVariable(env, 'DATA_KEY_ALT', dataKey('the previous DATA_KEY'), '', f),
    dataKeyOldFile: text('DATA_KEY_ALT_FILE'),
    entryTimeZone: zoneFrom(env, f),
    // 0 or less switches off trimming the price history.
    priceHistoryDays: int('PRICE_HISTORY_KEEP_DAYS', 1095, -1, 36_500),
    uploadQuotaMb: readVariable(env, 'UPLOAD_QUOTA_MB', positive, 2048, f),
    uploadTotalMb: readVariable(env, 'UPLOAD_TOTAL_MB', positive, 20_480, f),
    mailConsoleWithToken: env.MAIL_CONSOLE_WITH_TOKEN?.trim() === '1',
    imageUserAgent: text('IMG_USER_AGENT'),
    imageCacheMaxMb: readVariable(env, 'IMAGE_CACHE_MAX_MB', positive, 2048, f),
    imageFetchesPerMinute: int('IMAGE_FETCHES_PER_MINUTE', 1200, 1, 100_000),
    csvRowDeadlineMs: int('CSV_ROW_DEADLINE_MS', 120_000, 1, 86_400_000),
    barcodeBudgetMs: int('BARCODE_BUDGET_MS', 8000, 1, 60_000),
    jobParallel: int('JOB_PARALLEL', DEFAULT.jobParallel, 1, 64),
    bcryptWorker: optionalInt('BCRYPT_WORKERS', 1, 64),
    jobDeadlineSec: int('JOB_DEADLINE_SEC', DEFAULT.jobDeadlineSec, 1, 86_400),
    caCertificate: text('CA_CERTIFICATE'),
    behindTls: !!basis && /^https:\/\//i.test(basis),
    checkContract: env.CHECK_CONTRACT?.trim() === '1',
    queryBudget: env.QUERY_BUDGET?.trim() === '1' || (nodeEnv === 'test' && env.QUERY_BUDGET?.trim() !== '0'),
    contractSampleRate: readVariable(env, 'CONTRACT_SAMPLE_PERCENT', percent, 1, f) / 100,
    tlsNextSpki: readVariable(env, 'TLS_NEXT_SPKI', spkiList, [], f),
    androidCertificates: readVariable(env, 'PASSKEY_ANDROID_CERTIFICATES', androidCertificates, [], f),
    androidPackage: readVariable(env, 'PASSKEY_ANDROID_PACKAGE', packageName, 'ch.brickinventoryapp', f),
    attestationRoots,
    deviceKeyLegacyUntil: readVariable(env, 'DEVICE_KEY_OLD_UNTIL', legacyKeyUntil, LEGACY_CUTOFF, f),
    requestProofRequiredFrom: readVariable(
      env,
      'REQUEST_PROOF_REQUIRED_FROM',
      dayOrOff,
      nodeEnv === 'test' ? null : new Date(`${REQUEST_PROOF_DEFAULT_DAY}T00:00:00Z`),
      f,
    ),
    appDeletionStepUpFrom: readVariable(env, 'APP_DELETION_STEP_UP_FROM', dayOrOff, APP_DELETION_STEP_UP_DEFAULT, f),
    attestationRevocationDays: int('ATTESTATION_REVOCATION_DAYS', 7, 1, 90),
    attestationPatchAtLeast: readVariable(env, 'ATTESTATION_PATCH_MINIMUM', patchMonth, null, f),
  };
  checkHstsPreload(k, f);
  if (f.length) throw new ConfigError(f);
  return k;
}

/** In production and behind Caddy (APP_BASE_URL https://). COOKIE_SECURE=0 is the deliberate
 * exception for an operation without TLS. */
export function cookieSafe(k: AppConfig): boolean {
  return k.cookieSecure ?? (k.operation || k.behindTls);
}

const K = processWide('config', () => ({ v: null as Readonly<AppConfig> | null }));

/** Read on the first call and frozen: config() is on the hot path of every request, and
 * production does not change its environment at runtime. Tests that do say so with setConfig(). */
export function config(): Readonly<AppConfig> {
  K.v ??= Object.freeze(loadConfig(process.env));
  return K.v;
}

/** For tests: lay individual values over the read configuration; null lifts that. */
export function setConfig(part: Partial<AppConfig> | null): Readonly<AppConfig> {
  K.v = part ? Object.freeze({ ...loadConfig(process.env), ...part }) : null;
  return config();
}

/** For tests and scripts that change process.env after startup. */
export function readConfigNew(): Readonly<AppConfig> {
  return setConfig(null);
}

export function checkConfigOnStart(): AppConfig {
  try {
    return config();
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    log.error(`❌ ${e.message}\n   See .env.example.`);
    process.exit(1);
  }
}
