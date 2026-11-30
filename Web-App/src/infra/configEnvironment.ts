/** The names the configuration reads and how a raw value becomes a typed one. Declarative so that
 * a new variable is one line in config.ts, and every invalid value is reported with its name. */
import { readFileSync } from 'node:fs';
import { z } from 'zod';

export type Environment = Record<string, string | undefined>;

/** Docker secrets: if X_FILE is set, X comes from the file instead of from the environment,
 * which `docker inspect` and /proc/<pid>/environ show to anyone who looks there. */
export const FILE_VARIABLES = [
  'SESSION_SECRET',
  'PGPASSWORD',
  'PGSYSTEM_PASSWORD',
  'PGSYSTEM_WEB_PASSWORD',
  'DATABASE_URL',
  'ADMIN_PASSWORD',
] as const;

/** Transfers every readable X_FILE to X and removes X_FILE; a second call changes nothing. */
export function secretsFromFiles(env: Environment): string[] {
  const error: string[] = [];
  for (const name of FILE_VARIABLES) {
    const file = env[`${name}_FILE`]?.trim();
    if (!file) continue;
    if (env[name]) {
      error.push(`${name} and ${name}_FILE are both set — only one of them`);
      continue;
    }
    try {
      env[name] = readFileSync(file, 'utf8').replace(/\r?\n$/, '');
      delete env[`${name}_FILE`];
    } catch (e) {
      error.push(`${name}_FILE="${file}" is not readable (${(e as NodeJS.ErrnoException).code ?? e})`);
    }
  }
  return error;
}

/** Every variable loadConfig reads; .env.example names them all. */
export const VARIABLES = [
  'NODE_ENV',
  'PORT',
  'HSTS_MAX_AGE',
  'HSTS_INCLUDE_SUBDOMAINS',
  'METRICS_TOKEN',
  'METRICS_PORT',
  'TRUST_PROXY',
  'PROXY_NETWORK_CONFIRMED',
  'SESSION_SECRET',
  'COOKIE_SECURE',
  'SESSION_IDLE_MINUTES',
  'SESSION_MAX_HOURS',
  'SESSION_ADMIN_IDLE_MINUTES',
  'SESSION_ADMIN_MAX_HOURS',
  'TOKEN_IDLE_DAYS',
  'TOKEN_MAX_DAYS',
  'ROLE',
  'DATABASE_URL',
  'PGHOST',
  'PGPORT',
  'PGUSER',
  'PGPASSWORD',
  'PGDATABASE',
  'PGSYSTEM_USER',
  'PGSYSTEM_PASSWORD',
  'PGSYSTEM_WEB_USER',
  'PGSYSTEM_WEB_PASSWORD',
  'PGSSLMODE',
  'PG_POOL_MAX',
  'PG_POOL_MIN',
  'PG_IDLE_MS',
  'PG_CONN_MS',
  'PG_STMT_MS',
  'ADMIN_PASSWORD',
  'APP_BASE_URL',
  'APP_BASE_URL_MISSING_OK',
  'APP_ROOT',
  'APP_VERSION',
  'DATA_KEY',
  'DATA_KEY_FILE',
  'DATA_KEY_ALT',
  'DATA_KEY_ALT_FILE',
  'ACQUISITION_TIME_ZONE',
  'TZ',
  'PRICE_HISTORY_KEEP_DAYS',
  'UPLOAD_QUOTA_MB',
  'UPLOAD_TOTAL_MB',
  'MAIL_CONSOLE_WITH_TOKEN',
  'IMG_USER_AGENT',
  'IMAGE_CACHE_MAX_MB',
  'IMAGE_FETCHES_PER_MINUTE',
  'CSV_ROW_DEADLINE_MS',
  'JOB_PARALLEL',
  'BCRYPT_WORKERS',
  'JOB_DEADLINE_SEC',
  'CA_CERTIFICATE',
  'CHECK_CONTRACT',
  'PASSKEY_ANDROID_CERTIFICATES',
  'PASSKEY_ANDROID_PACKAGE',
  'DB_SUPERUSER_ALLOWED',
  'ATTESTATION_ROOTS',
  'DEVICE_KEY_OLD_UNTIL',
  'ATTESTATION_REVOCATION_DAYS',
  'ATTESTATION_PATCH_MINIMUM',
  ...FILE_VARIABLES.map(n => `${n}_FILE` as const),
] as const;

/** Renamed from German to English; the old name still counts, and startup names it
 * (server.ts), so that an existing .env keeps working until it is switched over. */
export const RENAMED_VARIABLES: Readonly<Record<string, string>> = {
  ROLE: 'ROLLE',
  PROXY_NETWORK_CONFIRMED: 'PROXY_NETZ_BESTAETIGT',
  APP_BASE_URL_MISSING_OK: 'APP_BASE_URL_FEHLT_OK',
  ACQUISITION_TIME_ZONE: 'ERFASSUNG_ZEITZONE',
  UPLOAD_QUOTA_MB: 'UPLOAD_KONTINGENT_MB',
  UPLOAD_TOTAL_MB: 'UPLOAD_GESAMT_MB',
  MAIL_CONSOLE_WITH_TOKEN: 'MAIL_KONSOLE_MIT_TOKEN',
  IMAGE_CACHE_MAX_MB: 'BILD_CACHE_MAX_MB',
  IMAGE_FETCHES_PER_MINUTE: 'BILD_ABRUFE_JE_MINUTE',
  CSV_ROW_DEADLINE_MS: 'CSV_ZEILE_FRIST_MS',
  JOB_PARALLEL: 'AUFTRAG_PARALLEL',
  BCRYPT_WORKERS: 'BCRYPT_ARBEITER',
  JOB_DEADLINE_SEC: 'AUFTRAG_FRIST_SEK',
  CA_CERTIFICATE: 'CA_ZERTIFIKAT',
  CHECK_CONTRACT: 'VERTRAG_PRUEFEN',
  PASSKEY_ANDROID_CERTIFICATES: 'PASSKEY_ANDROID_ZERTIFIKATE',
  PASSKEY_ANDROID_PACKAGE: 'PASSKEY_ANDROID_PAKET',
  DB_SUPERUSER_ALLOWED: 'DB_SUPERUSER_ERLAUBT',
  ATTESTATION_ROOTS: 'ATTESTATION_WURZELN',
  DEVICE_KEY_OLD_UNTIL: 'GERAETESCHLUESSEL_ALT_BIS',
  ATTESTATION_REVOCATION_DAYS: 'ATTESTATION_WIDERRUF_TAGE',
  ATTESTATION_PATCH_MINIMUM: 'ATTESTATION_PATCH_MINDESTENS',
};

/** The environment with every old name copied to its new one, unless the new one is set. */
export function withRenamedVariables(env: Environment): Environment {
  const out: Environment = { ...env };
  for (const [renamed, previous] of Object.entries(RENAMED_VARIABLES))
    if (out[renamed] === undefined && env[previous] !== undefined) out[renamed] = env[previous];
  return out;
}

/** Old names that are set: `OLD → NEW`, for the warning at startup. */
export function renamedInUse(env: Environment): string[] {
  return Object.entries(RENAMED_VARIABLES)
    .filter(([, previous]) => env[previous] !== undefined)
    .map(([renamed, previous]) => `${previous} → ${renamed}`);
}

export function developmentEnvironment(env: Environment): boolean {
  return ['development', 'test'].includes(env.NODE_ENV?.trim() ?? '');
}

// ── Value shapes ────────────────────────────────────────────────────────────────────────────
// A schema sees the trimmed raw text; an empty or missing value never reaches it (default).

export const integerIn = (min: number, max: number) =>
  z
    .string()
    .transform(Number)
    .refine(n => Number.isInteger(n) && n >= min && n <= max, `is not an integer from ${min} to ${max}`);

export const positive = z
  .string()
  .transform(Number)
  .refine(n => Number.isFinite(n) && n > 0, 'is not a positive number');

export const flag = z.enum(['1', 'true', '0', 'false'], 'is neither 1 nor 0').transform(v => v === '1' || v === 'true');

/** Reads one variable through its schema; an invalid value is reported and yields the default. */
export function readVariable<T, D>(
  env: Environment,
  name: string,
  schema: z.ZodType<T>,
  fallback: D,
  error: string[],
): T | D {
  const raw = env[name]?.trim();
  if (raw === undefined || raw === '') return fallback;
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  error.push(`${name}="${raw}" ${r.error.issues[0]?.message ?? 'is invalid'}`);
  return fallback;
}
