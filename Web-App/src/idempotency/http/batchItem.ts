/** Idempotency for one item of a batch (the app's outbox): the same rules as the header on a single request, so a
 * retried batch replays what a lost answer carried, and a key sent alone before is replayed in a batch too. */
import { reportError } from '../../infra/error';
import * as service from '../service';
import type { IdempotencyServices } from '../area';

export interface ItemAnswer {
  status: number;
  body: unknown;
}

/** [fail] turns a refusal into the item's answer; [run] does the work and answers, 5xx released for another try. */
export async function idempotentItem(
  d: IdempotencyServices,
  uid: number,
  key: string,
  request: { method: string; path: string; body: unknown; isAdmin: boolean },
  fail: (
    kind: 'conflict' | 'unprocessable',
    code: 'idempotency_key_mismatch' | 'idempotency_running' | 'idempotency_not_repeatable',
  ) => ItemAnswer,
  run: () => Promise<ItemAnswer>,
): Promise<ItemAnswer> {
  const fp = service.fingerprint(request.method, request.path, request.body, request.isAdmin);
  const outcome = await d.begin(uid, key, fp);
  if (outcome.kind === 'different') return fail('unprocessable', 'idempotency_key_mismatch');
  if (outcome.kind === 'running') return fail('conflict', 'idempotency_running');
  if (outcome.kind === 'not_replayable') return fail('conflict', 'idempotency_not_repeatable');
  if (outcome.kind === 'replay') return { status: outcome.status, body: JSON.parse(outcome.response) as unknown };
  let answer: ItemAnswer;
  try {
    answer = await d.withEffectMark(uid, key, run);
  } catch (e) {
    // run() answers errors itself; anything that still escapes must not leave the key claimed.
    await d.release(uid, key, 500).catch((x: unknown) => reportError('idempotency:release', x));
    throw e;
  }
  await d.end(uid, key, answer.status, JSON.stringify(answer.body));
  return answer;
}
