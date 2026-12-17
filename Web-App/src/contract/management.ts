import { z } from 'zod';
import {
  type Route,
  time,
  whole,
  WITHOUT_BODY,
  TEXT,
  YES_NO,
  query,
  Q,
  PAGE,
  PAGES_DETAIL,
  outdated,
  CALLERS,
} from './base';
import { GenericAdminResponse, ImportRow } from './shared';
import { input } from './input';
import { GLOBAL_RULES } from './globalRules';

export { ImportRow };

export const ApiLimits = z.looseObject({
  rebrickable: z.number().int(),
  bricklink: z.number().int(),
  brickset: z.number().int(),
});

export const ApiLimitsResponse = z.looseObject({
  success: z.boolean(),
  limits: ApiLimits,
});

/** A sentence as a code with values; the clients hold the words (web locales, strings.xml). With
 * `ago: 'holding'` the part is prefixed with the `holding` word. Code `text` carries data verbatim. */
export const TextPart = z.object({
  code: z.string(),
  values: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  ago: z.literal('holding').optional(),
});

export const JobProgress = z.looseObject({
  done: z.number().int().nullable().optional(),
  total: z.number().int().nullable().optional(),
  // compat: contract-outdated-fields
  text: outdated(z.string().nullable().optional(), 'parts'),
  parts: z.array(TextPart).optional(),
});

export const Job = z.looseObject({
  id: z.string(),
  type: z.string(),
  status: z.string(),
  attempts: z.number().int(),
  max_attempts: z.number().int(),
  due_at: time.nullable(),
  deadline_at: time.nullable(),
  started_at: time.nullable(),
  created_at: time.nullable(),
  updated_at: time.nullable(),
  progress: JobProgress.nullable(),
  error_message: z.string().nullable(),
  scheduled: z.boolean(),
  /** Postponed (quota, throttling): waits until due_at, `error_message` names the reason. */
  waiting: z.boolean(),
  set_number: z.string().nullable(),
});

export const JobCounter = z.looseObject({
  type: z.string(),
  status: z.string(),
  count: z.number().int(),
});

export const JobPause = z.looseObject({
  type: z.string(),
  until_at: time.nullable(),
  reason: z.string().nullable(),
});

export const JobProcess = z.looseObject({
  heartbeat: z.string().nullable(),
  age_seconds: z.number().int().nullable(),
  running: z.boolean(),
});

export const JobQueueResponse = z.looseObject({
  success: z.boolean(),
  jobs: z.array(Job),
  summary: z.array(JobCounter),
  pauses: z.array(JobPause),
  image_demand: z.number().int(),
  job_process: JobProcess,
});

export const JobChange = z.looseObject({
  success: z.boolean(),
  id: z.string(),
  status: z.string(),
});

export const JobKindDrain = z.looseObject({
  success: z.boolean(),
  kind: z.string(),
  removed: z.number().int(),
});

export const JobKindStart = z.looseObject({
  success: z.boolean(),
  kind: z.string(),
  started: z.boolean(),
});

export const BricksetQueueEntry = z.looseObject({
  created_at: time.nullable(),
  set_number: z.string(),
  name: z.string().nullable(),
  attempts: z.number().int(),
  retry_after: z.string().nullable(),
  last_error: z.string().nullable(),
});

export const BricksetQueueResponse = z.looseObject({
  success: z.boolean(),
  ...PAGES_DETAIL,
  count: z.number().int(),
  entries: z.array(BricksetQueueEntry),
});

export const RateLimit = z.looseObject({
  date: z.string().nullable().optional(),
  count: z.number().int(),
  limit: z.number().int(),
  remaining: z.number().int(),
});

export const RateLimits = z.looseObject({
  bricklink: RateLimit,
  rebrickable: RateLimit,
  brickset: RateLimit,
});

export const DbPool = z.looseObject({ total: whole, idle: whole, waiting: whole, active: whole });

export const CacheStatsResponse = z.looseObject({
  db_pool: DbPool,
  /** When scripts/ops/backup.sh last finished (its marker in the data folder); null without one. */
  last_backup_at: time.nullable(),
  success: z.boolean(),
  prices: z.number().int(),
  subsets: z.number().int(),
  catalog: z.number().int(),
  price_stale: z.number().int(),
  rate_limits: RateLimits.nullable(),
  /** Parts of the response that carry only substitute values after an error. */
  degraded: z.array(z.string()).optional(),
});

/** App accesses without a request key and the day from which they end (null: never). */
export const RequestBindingResponse = z.looseObject({
  success: z.literal(true),
  unbound_families: z.number().int(),
  required_from: z.string().nullable(),
});

export const CacheTtlResponse = z.looseObject({
  success: z.boolean(),
  ttl: z.string(),
});

export const CsvImportStatus = z.looseObject({
  code: z.string().nullable().optional(),
  results: z.array(ImportRow).optional(),
  success: z.boolean(),
  status: z.string().optional(),
  total: z.number().int().optional(),
  done: z.number().int().optional(),
  current: z.string().nullable().optional(),
  ok: z.number().int().optional(),
  warn: z.number().int().optional(),
  err: z.number().int().optional(),
  error: z.string().nullable(),
  finished_at: time.optional(),
});

export const JobSchedule = z.looseObject({
  type: z.string(),
  time: time.nullable().optional(),
  minutes: z.number().int().nullable().optional(),
});

export const JobStatus = z.looseObject({
  last_run: z.union([z.string(), z.number()]).nullable().optional(),
  can_redownload: z.boolean().optional(),
  queue: z.number().int().nullable().optional(),
  queue_last_run: z.union([z.string(), z.number()]).nullable().optional(),
  /** The tile's name is its key in `jobs`. */
  // compat: contract-outdated-fields
  label: outdated(z.string(), 'the key in jobs'),
  status: z.string(),
  progress: z.number().int(),
  total: z.number().int(),
  // compat: contract-outdated-fields
  sub: outdated(z.string().nullable().optional(), 'sub_parts'),
  sub_parts: z.array(TextPart),
});

/** Counts only the database knows, for the admin's catalog panel. */
export const JobsDatabase = z.looseObject({
  instr_queue: z.looseObject({ pending: whole, done: whole, failed: whole }),
  bl_mapping: z.looseObject({ mapped: whole, total: whole }),
  csv_cache: z.looseObject({ parts: whole, inventory_parts: whole, last_sync: z.string().nullable() }),
});

export const JobsResponse = z.looseObject({
  db: JobsDatabase,
  success: z.boolean(),
  jobs: z.record(z.string(), JobStatus),
  schedules: z.record(z.string(), JobSchedule),
  degraded: z.array(z.string()).optional(),
  proxy_hint: z
    .object({
      kind: z.enum(['gateway', 'docker_network', 'single_address']),
      vars: z.object({ ip: z.string(), minutes: whole.optional(), count: whole.optional() }),
    })
    .nullable()
    .optional(),
});

export const LogRow = z.looseObject({
  id: z.number().int().nullable().optional(),
  level: z.string().nullable().optional(),
  message: z.string().nullable().optional(),
  logged_at: time.nullable().optional(),
});

export const LogResponse = z.looseObject({
  success: z.boolean(),
  minutes: z.number().int(),
  count: z.number().int(),
  logs: z.array(LogRow),
});

export const PriceJobState = z.looseObject({
  success: z.boolean(),
  job: z.looseObject({
    running: z.boolean(),
    last_run: time.nullable(),
    next_run: time.nullable(),
    last_errors: whole,
    log: z.array(z.string()),
    last_duration: z.number().nullable().optional(),
    last_updated: z.number().nullable().optional(),
    progress: z.looseObject({ current: whole, total: whole, set: z.string().nullable() }).nullable().optional(),
  }),
  rate_limit: z.looseObject({ count: whole, limit: whole, remaining: whole, date: z.string().nullable().optional() }),
});
/** The admin log, newest first; `admin_name` is the acting admin's user name (null once deleted). */
export const LogEntries = z.looseObject({
  success: z.literal(true),
  entries: z.array(
    z.looseObject({
      id: whole,
      occurred_at: time,
      action: z.string(),
      details: z.string().nullable(),
      target_id: whole.nullable(),
      target_name: z.string().nullable(),
      admin_id: whole.nullable(),
      admin_name: z.string().nullable(),
    }),
  ),
});
export const ImageDiagnosis = z.looseObject({
  success: z.literal(true),
  set_number: z.string(),
  /** Codes with values, for an admin reading the response raw; no client renders them. */
  findings: z.array(TextPart),
  database: z.looseObject({
    account_count: whole,
    image_local: z.string().nullable(),
    image_url: z.string().nullable(),
    catalog_image: z.string().nullable(),
  }),
  local: z.looseObject({
    original: z.looseObject({ existing: z.boolean(), bytes: whole, changed: time.nullable().optional() }),
    preview: z.looseObject({ existing: z.boolean(), bytes: whole, changed: time.nullable().optional() }),
  }),
  proxy: z.looseObject({ cached: z.boolean(), address: z.string().nullable().optional() }),
  marker: z.looseObject({ since: time.nullable(), reason: z.string().nullable() }).nullable(),
});
export const ImageMarkerForgotten = z.looseObject({ success: z.literal(true), removed: whole, hint: z.string() });

/** Diagnostics for the admin: the UI shows their fields raw. */
export const Diagnose = z.record(z.string(), z.unknown());

/** The admin's bulk responses with what the individual route says about it. */
export const AdminMessage = GenericAdminResponse.extend({ message: z.string() });
/** Instructions re-queued; without missing ones, `message` says why none. */
export const InstructionsEnqueued = GenericAdminResponse.extend({ enqueued: whole, message: z.string().optional() });
export const CatalogImagesEnqueued = GenericAdminResponse.extend({
  queued: whole,
  pending: whole,
  skipped: whole,
  discarded: whole,
  duration_minutes: whole,
});
export const AdminStarted = GenericAdminResponse.extend({ started: z.boolean() });
export const AdminSet = GenericAdminResponse.extend({ set_number: z.string() });
export const AdminTtl = GenericAdminResponse.extend({ ttl: z.union([z.string(), whole]) });
export const AdminCondition = GenericAdminResponse.extend({ condition: z.string().nullable() });
export const AdminTheme = GenericAdminResponse.extend({ theme: z.string() });

export const routes = {
  // The rows of a running import: as many as the one file has.
  'GET /api/v2/sets/import/csv/status': { access: 'login', small: true, response: CsvImportStatus },
  'GET /api/v2/sets/import/csv/stream': {
    access: 'login',
    kind: 'stream',
    event: CsvImportStatus,
    query: query({ language: Q.text(2) }),
  },
  'GET /api/v2/admin/logs': {
    access: 'admin',
    small: true,
    response: LogResponse,
    query: query({ minutes: Q.number() }),
  },
  'GET /api/v2/admin/jobs': { access: 'admin', response: JobsResponse, small: true },
  'GET /api/v2/admin/brickset-queue': { access: 'admin', response: BricksetQueueResponse, query: query(PAGE) },
  'GET /api/v2/admin/cache-stats': { access: 'admin', response: CacheStatsResponse, small: true },
  'GET /api/v2/admin/cache-ttl': { access: 'admin', response: CacheTtlResponse },
  'GET /api/v2/admin/request-binding': {
    access: 'admin',
    clients: CALLERS.webAdministration,
    response: RequestBindingResponse,
  },
  'GET /api/v2/admin/api-limits': { access: 'admin', response: ApiLimitsResponse },
  'GET /api/v2/admin/job-queue': {
    access: 'admin',
    small: true,
    response: JobQueueResponse,
    query: query({ status: Q.text(60), kind: Q.text(40) }),
  },
  'POST /api/v2/sets/import/csv/cancel': { access: 'login', input: WITHOUT_BODY, response: GenericAdminResponse },
  'POST /api/v2/admin/job-schedule': {
    access: 'admin',
    input: z.strictObject({
      name: TEXT(40),
      time: TEXT(5).nullable().optional(),
      minutes: GLOBAL_RULES.price_job_interval_minutes.nullable().optional(),
    }),
    response: GenericAdminResponse,
  },
  'POST /api/v2/admin/catalog-images': {
    access: 'admin',
    input: z.strictObject({ all_again: YES_NO.optional() }),
    response: CatalogImagesEnqueued,
  },
  'POST /api/v2/admin/brickset-queue/:setNumber/retry': { access: 'admin', input: WITHOUT_BODY, response: AdminSet },
  'DELETE /api/v2/admin/brickset-queue/:setNumber': { access: 'admin', input: WITHOUT_BODY, response: AdminSet },
  'POST /api/v2/admin/cache-ttl': {
    access: 'admin',
    input: z.strictObject({ ttl: GLOBAL_RULES.price_cache_ttl }),
    response: AdminTtl,
  },
  'POST /api/v2/admin/cache-clear': {
    access: 'admin',
    input: z.strictObject({ all: YES_NO.optional() }),
    response: AdminMessage,
  },
  'PUT /api/v2/admin/api-limits': {
    access: 'admin',
    input: z.strictObject({
      rebrickable: GLOBAL_RULES.api_limit_rebrickable.optional(),
      bricklink: GLOBAL_RULES.api_limit_bricklink.optional(),
      brickset: GLOBAL_RULES.api_limit_brickset.optional(),
    }),
    response: GenericAdminResponse,
  },
  'POST /api/v2/admin/redownload-missing-images': { access: 'admin', input: WITHOUT_BODY, response: AdminStarted },
  'POST /api/v2/admin/job-queue/:id/cancel': { access: 'admin', input: WITHOUT_BODY, response: JobChange },
  'POST /api/v2/admin/job-queue/:id/retry': {
    access: 'admin',
    clients: CALLERS.appFeature,
    input: WITHOUT_BODY,
    response: JobChange,
  },
  'POST /api/v2/admin/job-queue/kind/:kind/now': { access: 'admin', input: WITHOUT_BODY, response: JobKindStart },
  'DELETE /api/v2/admin/job-queue/kind/:kind': { access: 'admin', input: WITHOUT_BODY, response: JobKindDrain },
  'POST /api/v2/admin/trigger-csv-sync': { access: 'admin', input: WITHOUT_BODY, response: GenericAdminResponse },
  'POST /api/v2/admin/reimport-instructions': { access: 'admin', input: WITHOUT_BODY, response: InstructionsEnqueued },
  'POST /api/v2/admin/trigger-price-job': { access: 'admin', input: WITHOUT_BODY, response: AdminStarted },
  'POST /api/v2/admin/default-condition': {
    access: 'admin',
    input: z.strictObject({ condition: GLOBAL_RULES.default_price_condition }),
    response: AdminCondition,
  },
  'GET /api/v2/admin/job-status': { access: 'admin', clients: CALLERS.webAdministration, response: PriceJobState },
  'GET /api/v2/admin/audit-log': {
    access: 'admin',
    clients: CALLERS.webAdministration,
    small: true,
    response: LogEntries,
  },
  'GET /api/v2/admin/image-diag/:setNumber': {
    access: 'admin',
    clients: CALLERS.operator,
    small: true,
    response: ImageDiagnosis,
  },
  'POST /api/v2/admin/forget-image-misses': {
    access: 'admin',
    clients: CALLERS.operator,
    input: z.strictObject({ set_numbers: z.array(TEXT(40)).max(10_000).optional(), thumbs: YES_NO.optional() }),
    response: ImageMarkerForgotten,
  },
  'POST /api/v2/admin/img-probe': {
    access: 'admin',
    clients: CALLERS.operator,
    response: Diagnose,
    input: z.strictObject({ url: input.requiredText(2048, 'invalid', 'url_missing_https') }),
  },
  'POST /api/v2/admin/price-probe': {
    access: 'admin',
    clients: CALLERS.operator,
    response: Diagnose,
    input: z.strictObject({
      set: input.requiredText(64, 'invalid', 'set_parameter_missing'),
      live: z.boolean().optional(),
    }),
  },
} satisfies Record<string, Route>;
