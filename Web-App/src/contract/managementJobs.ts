// The schemas of the job queue and the job runs the admin pages show.
import { z } from 'zod';
import { time, whole, outdated } from './base';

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
