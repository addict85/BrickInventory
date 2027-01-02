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
import {
  LEGACY_CUTOFF,
  acceptedApp,
  checkHstsPreload,
  dataKey,
  dayOrOff,
  factorDefault,
  httpAddress,
  legacyKeyUntil,
  patchMonth,
  percent,
  type ProofAddress,
  proofAddress,
  role,
  secondFactorScope,
  spkiList,
  zoneFrom,
} from './configFields';
export {
  appBindingHint,
  confirmedExceptions,
  databaseConnection,
  sessionSecretRule,
  startBans,
  systemConnection,
  systemWebConnection,
} from './configChecks';

/** Which process this is and where its files lie. */
export interface RuntimeConfig {
  production: boolean;
  nodeEnv: string;
  /** Only explicitly development or test: without NODE_ENV the production rules apply. */
  development: boolean;
  /** Everything except development/test: even without NODE_ENV the production prohibitions apply. */
  operation: boolean;
  role: Role;
  /** For a hint at startup. */
  deprecated: string[];
  /** Old variable names still in use (`ALT → NEU`), for a warning at startup. */
  renamed: string[];
  appRoot: string | null;
  appVersion: string | null;
  entryTimeZone: string;
}

/** The connection pools and the exceptions from the database start checks. */
interface DatabaseConfig {
  /** Three separate ways out of the database start checks in production (UPGRADE.md#superuser-ausnahme):
   * connecting as superuser, a runtime role that escapes row security, a web process that may assert_account. */
  dbAllowSuperuser: boolean;
  dbAllowRowSecurityBypass: boolean;
  dbAllowWebAccountAssert: boolean;
  /** Lets the jobs process run its system frame as a role that lifts row security (BYPASSRLS). */
  dbAllowJobsSystemBypass: boolean;
  /** DB_SUPERUSER_ALLOWED=1 still opens all three; startup warns about it. */
  dbAllowAllLegacy: boolean;
  pgPoolMax: number | null;
  pgStmtMs: number;
}

/** The data key that encrypts secrets, and its predecessor during a rotation. */
interface KeyConfig {
  dataKey: string;
  /** Path of the key file; null: <APP_ROOT>/keys/data-key. */
  dataKeyFile: string | null;
  /** The operator's word that the data key is lost for good: the start may then create a new one. */
  dataKeyCreate: boolean;
  /** The previous key during a rotation (DATA_KEY_ALT or the file). */
  dataKeyOld: string;
  dataKeyOldFile: string | null;
}

/** Under which address users reach the server. */
export interface AddressConfig {
  appBaseUrl: string | null;
  behindTls: boolean;
}

/** The HTTP edge: port, proxy, headers, metrics and the contract check. */
export interface HttpConfig {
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
  /** Where the running code is published (AGPL section 13); a modified fork points to its own. */
  sourceUrl: string;
  /** The offline start of the installed app (/sw.js); false serves a worker that removes itself. */
  serviceWorker: boolean;
  /** Only in tests: check responses against the API contract (src/http/contractRouter.ts). */
  checkContract: boolean;
  /** Name the statement count of each API response in X-Query-Count (src/http/queryTally.ts); on in tests. */
  queryBudget: boolean;
  /** Share of responses (0–1) checked against the contract in operation; a deviation is only
   * logged and counted (contract_response_mismatch_total), the response stays as it is. */
  contractSampleRate: number;
}

/** The certificates an app may trust. */
export interface TlsConfig {
  /** PEM; null: no own CA. */
  caCertificate: string | null;
  /** Where the server asks for its own certificate before it proves itself to an app; null: it cannot. `guessed`: the
   * address of the trusted proxy, not named by the operator (src/infra/ownLeaf.ts). */
  tlsProofAddress: ProofAddress | null;
  /** The operator said TLS_PROOF_ADDRESS=off: nothing is missing. */
  tlsProofOff: boolean;
  /** SPKI SHA-256 (Base64) of the next TLS keys; the Android app accepts them silently once announced. */
  tlsNextSpki: string[];
}

/** What decides whether a cookie is marked secure. */
interface CookieConfig {
  /** null: according to NODE_ENV (secure only in production). */
  cookieSecure: boolean | null;
}

/** Browser sessions and their deadlines. */
export interface SessionConfig {
  sessionSecret: string | undefined;
  sessionIdleMin: number;
  sessionMaxHours: number;
  /** An open admin session is worth more: shorter, at most the general deadlines. */
  sessionAdminIdleMin: number;
  sessionAdminMaxHours: number;
}

/** Accounts and their device accesses. */
export interface AccountConfig {
  adminPassword: string;
  /** Who must set up a code generator before anything else works (openFactorRequired). */
  requireSecondFactor: 'admins' | 'all';
  /** null: according to cores and cgroup quota (src/account/credentials/hashLimit.ts). */
  bcryptWorker: number | null;
  tokenIdleDays: number;
  /** Upper bound of a device access from login on; the swap inherits it, then the app signs in again. */
  tokenMaxDays: number;
  /** The same for a token minted in the browser (POST /auth/token-create): it carries no request key. */
  webTokenMaxDays: number;
}

/** Which app counts as ours. */
export interface AcceptedAppConfig {
  /** SHA-256 of the signing certificates the server accepts an app by, 64 hex characters in upper case: the
   * published app's plus PASSKEY_ANDROID_CERTIFICATES. */
  androidCertificates: string[];
  androidPackage: string;
}

/** Device keys, their attestation and the signature of requests. */
export interface DeviceKeyConfig {
  /** PEM instead of the Google roots; only in development and test (src/devices/attestation). */
  attestationRoots: string | null;
  /** Until then, device keys registered before the attestation apply (UPGRADE.md). */
  deviceKeyLegacyUntil: Date;
  /** From this day an app token family without a request key is refused once its deposit window has passed
   * (src/devices/requestProof.ts); null (`off`) keeps unbound families working. Without a value:
   * REQUEST_PROOF_DEFAULT_DAY, except under NODE_ENV=test. */
  requestProofRequiredFrom: Date | null;
  /** A device whose attestation can never hold may bind its access to a key all the same, marked as not attested. The
   * server cannot tell such a device from a lie, so it applies to every app sign-in: off unless the operator decides. */
  requestKeyWithoutAttestation: boolean;
  /** Google's revocation list may be at most this old; if older, the server accepts no key. */
  attestationRevocationDays: number;
  attestationPatchAtLeast: number | null;
}

/** How the server appears to third parties, and which it may ask. */
export interface ExternalSourcesConfig {
  /** Off: no request to LEGO's own hosts (gift card balance, instruction PDFs); the operator's choice
   * when the lookup or the downloads are not wanted (docs/THIRD-PARTY-DATA.md). */
  legoComRequests: boolean;
  imageUserAgent: string | null;
}

/** The image cache and its fetches. */
export interface ImagesConfig {
  imageCacheMaxMb: number;
  imageFetchesPerMinute: number;
}

/** How much the uploads may occupy. */
interface UploadLimits {
  uploadQuotaMb: number;
  uploadTotalMb: number;
}

/** Time limits of the CSV import and of a scan. */
export interface SetsConfig {
  csvRowDeadlineMs: number;
  barcodeBudgetMs: number;
}

export interface FinancesConfig {
  priceHistoryDays: number;
}

export interface MailConfig {
  mailConsoleWithToken: boolean;
}

/** The worker of the jobs process. */
interface JobsConfig {
  jobParallel: number;
  jobDeadlineSec: number;
}

/** Everything the environment says. Only the start and the HTTP edge see the whole; an area names the groups it needs in
 * its dependencies, so its code cannot reach for the settings of another one. */
export interface AppConfig
  extends RuntimeConfig,
    DatabaseConfig,
    KeyConfig,
    AddressConfig,
    HttpConfig,
    TlsConfig,
    CookieConfig,
    SessionConfig,
    AccountConfig,
    AcceptedAppConfig,
    DeviceKeyConfig,
    ExternalSourcesConfig,
    ImagesConfig,
    UploadLimits,
    SetsConfig,
    FinancesConfig,
    MailConfig,
    JobsConfig {}

type Role = 'web' | 'jobs' | 'both';

/** The published code of this project; SOURCE_URL replaces it for a modified fork. */
const DEFAULT_SOURCE_URL = 'https://github.com/addict85/BrickInventory';

/** Other modules name these too; a session lasts one week at most, like the browser token. */
export const DEFAULT = {
  sessionIdleMin: 240,
  sessionMaxHours: 168,
  sessionAdminIdleMin: 30,
  sessionAdminMaxHours: 12,
  jobParallel: 4,
  jobDeadlineSec: 300,
} as const;

/** The message names every invalid variable.
 * @internal only tests read it */
export class ConfigError extends Error {
  constructor(readonly error: string[]) {
    super(`Invalid configuration:\n  - ${error.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

/** No longer read: still set in an .env or an own compose file, startup names them instead of ignoring them.
 * The pool timings became constants in db/pools.ts; no installation had a reason to tune them.
 * APP_DELETION_STEP_UP_FROM: final deletions always need the step-up (`off` is a start ban, configChecks.ts). */
// compat: stale-variables
const STALE = [
  'WEB_WORKERS',
  'PG_POOL_MIN',
  'PG_IDLE_MS',
  'PG_CONN_MS',
  'PG_IDLE_TX_MS',
  'PG_LOCK_MS',
  'APP_DELETION_STEP_UP_FROM',
] as const;

/** @internal only tests read it */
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
  const config: AppConfig = {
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
    legoComRequests: readVariable(env, 'LEGO_COM_REQUESTS', flag, true, f),
    csvRowDeadlineMs: int('CSV_ROW_DEADLINE_MS', 120_000, 1, 86_400_000),
    barcodeBudgetMs: int('BARCODE_BUDGET_MS', 8000, 1, 60_000),
    jobParallel: int('JOB_PARALLEL', DEFAULT.jobParallel, 1, 64),
    bcryptWorker: optionalInt('BCRYPT_WORKERS', 1, 64),
    jobDeadlineSec: int('JOB_DEADLINE_SEC', DEFAULT.jobDeadlineSec, 1, 86_400),
    caCertificate: text('CA_CERTIFICATE'),
    tlsProofAddress: proofAddress(env, basis, f),
    tlsProofOff: env.TLS_PROOF_ADDRESS?.trim() === 'off',
    behindTls: !!basis && /^https:\/\//i.test(basis),
    checkContract: env.CHECK_CONTRACT?.trim() === '1',
    queryBudget: env.QUERY_BUDGET?.trim() === '1' || (nodeEnv === 'test' && env.QUERY_BUDGET?.trim() !== '0'),
    contractSampleRate: readVariable(env, 'CONTRACT_SAMPLE_PERCENT', percent, 1, f) / 100,
    tlsNextSpki: readVariable(env, 'TLS_NEXT_SPKI', spkiList, [], f),
    ...acceptedApp(env, f),
    attestationRoots,
    deviceKeyLegacyUntil: readVariable(env, 'DEVICE_KEY_OLD_UNTIL', legacyKeyUntil, LEGACY_CUTOFF, f),
    requestProofRequiredFrom: readVariable(
      env,
      'REQUEST_PROOF_REQUIRED_FROM',
      dayOrOff,
      nodeEnv === 'test' ? null : new Date(`${REQUEST_PROOF_DEFAULT_DAY}T00:00:00Z`),
      f,
    ),
    requestKeyWithoutAttestation: readVariable(env, 'REQUEST_KEY_WITHOUT_ATTESTATION', flag, false, f),
    attestationRevocationDays: int('ATTESTATION_REVOCATION_DAYS', 7, 1, 90),
    attestationPatchAtLeast: readVariable(env, 'ATTESTATION_PATCH_MINIMUM', patchMonth, null, f),
  };
  checkHstsPreload(config, f);
  if (f.length) throw new ConfigError(f);
  return config;
}

/** In production and behind a proxy with TLS (APP_BASE_URL https://). COOKIE_SECURE=0 is the deliberate
 * exception for an operation without TLS. */
export function cookieSafe(config: Pick<AppConfig, 'cookieSecure' | 'operation' | 'behindTls'>): boolean {
  return config.cookieSecure ?? (config.operation || config.behindTls);
}

const K = processWide('config', () => ({ v: null as Readonly<AppConfig> | null }));

/** Read on the first call and frozen: config() is on the hot path of every request, and
 * production does not change its environment at runtime. Tests that do say so with setConfig(). */
export function config(): Readonly<AppConfig> {
  K.v ??= Object.freeze(loadConfig(process.env));
  return K.v;
}

/** For a child process that must not know the secrets: only what Node itself needs. */
export function bareEnvironment(): NodeJS.ProcessEnv {
  const { NODE_ENV, PATH, LANG, TZ, NODE_V8_COVERAGE } = process.env;
  return { NODE_ENV, PATH, LANG, TZ, ...(NODE_V8_COVERAGE ? { NODE_V8_COVERAGE } : {}) };
}

/** For tests: lay individual values over the read configuration; null lifts that.
 * @internal only tests read it */
export function setConfig(part: Partial<AppConfig> | null): Readonly<AppConfig> {
  K.v = part ? Object.freeze({ ...loadConfig(process.env), ...part }) : null;
  return config();
}

/** For tests and scripts that change process.env after startup.
 * @internal only tests read it */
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
