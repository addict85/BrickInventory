import type { z } from 'zod';

/** Per kind the zod schema of the payload. Every area adds its kinds via `declare module`
 * (the area's jobs.ts): queuing is checked without this area knowing them. */
// biome-ignore lint/suspicious/noEmptyInterface: the areas extend it
export interface JobPayloads {}
export type JobKind = keyof JobPayloads & string;
export type PayloadSchema<A extends JobKind> = JobPayloads[A] extends z.ZodType ? JobPayloads[A] : never;
export type Payload<A extends JobKind> = z.output<PayloadSchema<A>>;
export type PayloadInput<A extends JobKind> = z.input<PayloadSchema<A>>;

/** Stored in jobs.status (migration 0136). */
const JOB_STATUSES = ['pending', 'running', 'done', 'error', 'cancelled'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** A sentence as a code with values: the clients hold the words, in the reader's language. */
export interface TextPart {
  code: string;
  values?: Record<string, number | string>;
  ago?: 'holding';
}

export const textPart = (code: string, values?: Record<string, number | string>): TextPart =>
  values ? { code, values } : { code };

export interface Progress {
  done?: number;
  total?: number;
  /** Read by the released app (android-v2026.11.30), hence German; clients render `parts`. */
  text?: string | null;
  parts?: TextPart[];
  [k: string]: unknown;
}

/** The state of a job that ended without some of its steps: codes in `without`, German words in the text. */
export const progressWithout = (missing: { code: string; word: string }[]): Progress => ({
  text: `ohne ${missing.map(m => m.word).join(', ')}`,
  without: missing.map(m => m.code),
});

/** What a service needs from the running job: report state, stop at the signal. */
export interface JobRun {
  readonly signal?: AbortSignal;
  progress?(f: Progress): Promise<boolean>;
}

/** Throws the reason for the abort; between two steps of a long run. */
export function checkAbort(run: JobRun | undefined): void {
  run?.signal?.throwIfAborted();
}

export interface JobRow {
  id: string;
  type: JobKind;
  payload: Record<string, unknown>;
  user_id: number | null;
  dedupe_key: string | null;
  status: JobStatus;
  attempts: number;
  max_attempts: number;
  locked_by: string | null;
  error_message: string | null;
}

export interface Enqueue {
  userId?: number | null;
  /** If an open job with this key already exists, no second one is added. */
  key?: string;
  maxAttempts?: number;
  afterSeconds?: number;
  /** Takes precedence over afterSeconds. */
  dueFrom?: Date;
  progress?: Progress;
}

export type Claim = Pick<JobRow, 'id' | 'locked_by'>;

/** If a remote side throttles, the whole kind waits, not one job. */

export interface Pause {
  type: string;
  until_at: Date;
  reason: string | null;
  level: number;
}

/** What a handler gets from the worker; the domain services only know this, not the worker. */
export interface JobContext {
  /** false: the job no longer belongs to this run (aborted, reassigned). */
  heartbeat(): Promise<boolean>;
  progress(f: Progress): Promise<boolean>;
  /** Aborted, reassigned or the process ends: fetches and loops stop. */
  readonly signal: AbortSignal;
  /** A long job stops at the next safe point. */
  readonly ended: boolean;
  readonly attempt: number;
}

/** Is returned and continued later without counting as failed. */
export class JobInterrupted extends Error {
  constructor() {
    super('job interrupted');
  }
}

export class JobLost extends Error {
  constructor() {
    super('the job no longer belongs to this run');
  }
}

/** The remote side throttles or a quota is exhausted. `counts`
 * decides whether it counts as an attempt (and thus ends at some point). */
export class JobMove extends Error {
  constructor(
    readonly dueAt: Date,
    readonly reason: string,
    readonly counts = false,
  ) {
    super(reason);
  }
}
