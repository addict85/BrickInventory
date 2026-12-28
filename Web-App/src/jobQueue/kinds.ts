/** The queue knows no kind: every area registers its own in the wiring,
 * with payload, executor and schedule (startup/wiring.ts). */
import type { z } from 'zod';
import type { JobKind, JobContext, JobRow, Payload, PayloadSchema } from './jobs';

export type Schedule =
  { daily: { setting: string; preset: string } } | { minutes: { setting?: string; preset: number; atLeast?: number } };

export interface Handler<A extends JobKind = JobKind> {
  run(payload: Payload<A>, job: JobContext, a: JobRow): Promise<void>;
  givenUp?(payload: Payload<A>, error: string, a: JobRow): Promise<void>;
  exclusive?: boolean;
  /** Someone sits in front of it: claimed before the others, and one place of the worker stays free for it. */
  interactive?: boolean;
}

export interface JobKindRegistration<A extends JobKind = JobKind> extends Handler<A> {
  kind: A;
  payload: PayloadSchema<A>;
  /** Without an account in the system frame, bypassing row security; the reason is here. */
  crossAccount?: string;
  schedule?: Schedule;
  /** If it carries an account's data (file content, parts lists), nothing of it stays after success. */
  discardPayload?: boolean;
  /** A frequent scheduled run whose success says nothing: its row goes instead of staying as 'done', so the
   * monitor shows its errors, not hundreds of empty runs a day. */
  forgetWhenDone?: boolean;
}

export function jobKind<A extends JobKind>(a: JobKindRegistration<A>): JobKindRegistration {
  return a as unknown as JobKindRegistration;
}

/** Throws already when queuing, not hours later in the worker. */
export class PayloadInvalid extends Error {}

export class Kinds {
  private readonly byKind = new Map<string, JobKindRegistration>();

  register(a: JobKindRegistration): void {
    if (this.byKind.has(a.kind)) throw new Error(`job kind ${a.kind} is already registered`);
    this.byKind.set(a.kind, a);
  }

  fromValue(kind: string): JobKindRegistration | undefined {
    return this.byKind.get(kind);
  }

  all(): JobKindRegistration[] {
    return [...this.byKind.values()];
  }

  check<A extends JobKind>(kind: A, raw: unknown): Payload<A> {
    const schema: z.ZodType | undefined = this.byKind.get(kind)?.payload;
    if (!schema) throw new PayloadInvalid(`unknown job kind ${kind}`);
    const r = schema.safeParse(raw);
    if (r.success) return r.data as Payload<A>;
    const i = r.error.issues[0];
    throw new PayloadInvalid(`payload for ${kind} invalid: ${i?.path.join('.') || '$'}: ${i?.message ?? ''}`);
  }
}
