import { z } from 'zod';
import { AdminCondition, AdminTheme, DbPool, TextPart } from './management';
import {
  type Route,
  Success,
  whole,
  time,
  legacyConfirmation,
  stepUpProof,
  stepUpProofInForm,
  WITHOUT_BODY,
  TEXT,
  CONDITION,
  SETTINGS,
  SIMPLE,
  CALLERS,
  outdated,
} from './base';
import { GLOBAL_RULES } from './globalRules';
import { DEGRADED, GenericResponse } from './shared';

/** What POST /settings accepts: global only from the admin, per account from everyone. */
export const GLOBAL_SETTINGS = [
  'bricklink_consumer_key',
  'bricklink_consumer_secret',
  'bricklink_token',
  'bricklink_token_secret',
  'brickset_api_key',
  'brickowl_api_key',
  'price_service',
  'rebrickable_api_key',
  'price_job_interval_minutes',
  'price_cache_ttl',
  'api_limit_rebrickable',
  'api_limit_bricklink',
  'api_limit_brickset',
  'api_limit_brickowl',
  'registration_enabled',
  'smtp_host',
  'smtp_port',
  'smtp_user',
  'smtp_pass',
  'smtp_from',
  'smtp_secure',
  'smtp_tls_fingerprint',
  'smtp_tls_ca',
  'default_price_condition',
  'default_currency',
  'voucher_country',
  'gift_card_balance_lookup',
  'brickinstructions_scans',
] as const;
export const ACCOUNT_SETTINGS = ['currency', 'language', 'user_default_condition', 'remove_empty_vouchers'] as const;
type Setting = (typeof GLOBAL_SETTINGS)[number] | (typeof ACCOUNT_SETTINGS)[number];
const settingFields = Object.fromEntries(
  [...GLOBAL_SETTINGS, ...ACCOUNT_SETTINGS].map(k => [k, SIMPLE.optional()]),
) as Record<Setting, z.ZodOptional<typeof SIMPLE>>;

export const AppThemeResponse = z.looseObject({
  success: z.boolean(),
  theme: z.string(),
  preset: z.string().nullable(),
  own: z.string().nullable(),
});

export const DefaultConditionResponse = z.looseObject({
  success: z.boolean(),
  condition: z.string(),
});

export const UserSettings = z.looseObject({
  currency: z.string(),
  price_condition: z.string(),
  // The installation's value; no account can set its own.
  // compat: contract-outdated-fields
  price_cache_ttl: outdated(z.string(), 'GET /api/v2/admin/cache-ttl'),
  default_price_condition: z.string(),
  user_default_condition: z.string().nullable(),
  effective_condition: z.string(),
  app_theme: z.string(),
  remove_empty_vouchers: z.boolean(),
});

export const SettingsResponse = z.looseObject({
  success: z.boolean(),
  settings: UserSettings,
});

export const StartupStatus = z.looseObject({
  error: z.string().nullable().optional(),
  path: z.string().nullable().optional(),
  ready: z.boolean(),
  /** The step as codes; the clients hold the words. */
  step_parts: z.array(TextPart),
  // Completed steps plus the share of the running one (2.37 = step 3 at 37 %).
  progress: z.number().nonnegative(),
  total: z.number().int(),
  sub: z.string().nullable(),
});

export const Setup = z.looseObject({
  success: z.literal(true),
  open: z.boolean(),
  change_password: z.boolean(),
  sources: z.looseObject({ rebrickable: z.boolean(), bricklink: z.boolean(), brickset: z.boolean() }),
});
/** State of the initial setup for the login page: switches and the public
 * root certificate, no accounts and no keys. */
export const SetupState = z.looseObject({
  success: z.literal(true),
  done: z.boolean(),
  configured: z.boolean(),
  steps: z.array(
    z.looseObject({
      id: z.string(),
      ok: z.boolean(),
      required: z.boolean(),
    }),
  ),
  ca: z.looseObject({
    existing: z.boolean(),
    fp_hex: z.string().optional(),
    cert_sha256: z.string().optional(),
    valid_until: z.string().optional(),
    download: z.string(),
  }),
  base_url: z.string().nullable(),
  https: z.boolean(),
  degraded: DEGRADED,
});
/** The settings as text, as they are stored; secrets masked. */
export const RawSettings = z.looseObject({
  success: z.literal(true),
  settings: z.record(z.string(), z.string()),
  /** The condition a new purchase starts with, as in GET /settings: the web asks for both in one request. */
  effective_condition: z.enum(['N', 'U']),
});
export const TlsState = z.looseObject({
  success: z.literal(true),
  https: z.boolean(),
  /** Whether a pairing QR code can be made: it needs APP_BASE_URL, so the page says so before the password. */
  pairing_available: z.boolean(),
  fp: z.string().nullable(),
  fp_hex: z.string().optional(),
  /** Under a public CA: the server's own key, which the app remembers and may ask to compare. */
  leaf_hex: z.string().optional(),
  cert_sha256: z.string().optional(),
  subject: z.string().optional(),
  valid_until: time.optional(),
  download: z.string().optional(),
});
export const Backup = z.looseObject({
  version: z.string(),
  exported_at: time,
  exported_by: z.string().nullable(),
  global: z.record(z.string(), z.string()),
  user_settings: z.record(z.string(), z.string()),
});
/** The import file: what the export writes, older versions included. Values are checked by GLOBAL_RULES. */
export const ConfigExport = z.looseObject({
  version: z.string().max(20).optional(),
  exported_at: z.string().max(40).optional(),
  exported_by: z.string().max(200).nullable().optional(),
  global: z.record(z.string().max(64), SIMPLE).optional(),
  user_settings: z.record(z.string().max(64), SIMPLE).optional(),
});
export const BackupRestored = z.looseObject({
  success: z.literal(true),
  imported: whole,
  /** Which settings the file could change: an account only its own, an admin the global ones too. */
  scope: z.enum(['user', 'all']),
  smtp_skipped: z.array(z.string()),
});
/** Reachable without login (compose.yaml); everything except the status only for the admin. */
export const Health = z.looseObject({
  status: z.enum(['ok', 'starting']),
  startup: StartupStatus.optional(),
  db_pool: DbPool.optional(),
  uptime_seconds: whole.optional(),
  /** Semantic version of the server (package.json), e.g. "1.0.0"; only for administrators ("More" page). */
  release: z.string().optional(),
});
/** `ready` answers 503 in the shape of every error response, plus status "unavailable". */
export const Heartbeat = z.strictObject({ status: z.literal('ok') });

/** Result of the sending; without error text on success. */
export const SmtpProbe = z.looseObject({
  mode: z.string().nullable(),
  success: z.boolean(),
});

export const SettingsSaved = GenericResponse.extend({ updated: whole });

export const routes = {
  'GET /api/v2/settings/theme': { access: 'public', response: AppThemeResponse },
  'GET /api/v2/settings': { access: 'login', clients: CALLERS.appOwnRead, response: SettingsResponse },
  'GET /api/v2/settings/default-condition': { access: 'login', response: DefaultConditionResponse },
  'GET /api/v2/startup-status': { access: 'public', response: StartupStatus, small: true },
  'POST /api/v2/settings/user/theme': {
    access: 'login',
    input: z.strictObject({ theme: TEXT(40).nullable().optional() }),
    response: AppThemeResponse,
  },
  'PUT /api/v2/settings': { access: 'login', input: SETTINGS, response: SettingsSaved },
  'POST /api/v2/settings/user/default-condition': {
    access: 'login',
    input: z.strictObject({ condition: CONDITION.nullable().optional() }),
    response: AdminCondition,
  },
  'POST /api/v2/settings/admin/theme': {
    access: 'admin',
    input: z.strictObject({ theme: GLOBAL_RULES.app_theme }),
    response: AdminTheme,
  },
  // `klein`: six fixed check steps that do not grow with the inventory.
  // Public: the login page asks what is still missing before the first account.
  'GET /api/v2/setup/state': {
    access: 'public',
    clients: CALLERS.webAdministration,
    response: SetupState,
    small: true,
  },
  'GET /api/v2/settings/setup': { access: 'admin', clients: CALLERS.webAdministration, response: Setup },
  'POST /api/v2/settings/setup/complete': {
    access: 'admin',
    clients: CALLERS.webAdministration,
    input: WITHOUT_BODY,
    response: Success,
  },
  'GET /api/v2/settings/raw': { access: 'login', clients: CALLERS.webAdministration, response: RawSettings },
  'GET /api/v2/settings/tls': { access: 'login', clients: CALLERS.webAdministration, response: TlsState },
  'GET /api/v2/settings/user/default-condition': {
    access: 'login',
    response: DefaultConditionResponse,
    deprecated:
      'Use GET /api/v2/settings (settings.effective_condition), which both apps read. Kept for the app up to ' +
      'android-v2026.12.10; dropped with API version 3.',
  },
  'POST /api/v2/settings': {
    access: 'login',
    clients: CALLERS.webAdministration,
    response: Success,
    // The proof is asked only for an administrator's global values; personal values save without it.
    ...stepUpProof(settingFields, 'admin_password'),
  },
  'GET /api/v2/settings/export': { access: 'login', clients: CALLERS.webFeature, response: Backup },
  'POST /api/v2/settings/import': {
    access: 'login',
    clients: CALLERS.webFeature,
    response: BackupRestored,
    // Like POST /settings: an administrator's file writes the installation's values.
    ...stepUpProofInForm('admin_password'),
  },
  'GET /api/v2/health': { access: 'public', clients: CALLERS.operatorAndAdministration, response: Health },
  'GET /api/v2/health/live': { access: 'public', clients: CALLERS.operator, response: Heartbeat },
  'GET /api/v2/health/ready': { access: 'public', clients: CALLERS.operator, response: Heartbeat },
  'GET /api/v2/settings/export/data': { access: 'login', kind: 'zip' },
  'POST /api/v2/settings/smtp-test': {
    access: 'admin',
    clients: CALLERS.webAdministration,
    response: SmtpProbe,
    ...legacyConfirmation({ to: TEXT(320).optional() }),
  },
  'POST /api/v2/settings/test-source': {
    access: 'admin',
    clients: CALLERS.webAdministration,
    input: z.strictObject({ source: TEXT(40) }),
    response: Success,
  },
} satisfies Record<string, Route>;
