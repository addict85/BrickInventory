/** One job 'followup' per step, so that an error is retried and visible in the admin. */
import { type Payload, checkAbort, type JobRun } from '../jobQueue';
import type { ManagementContext } from './context';
import { log } from '../infra/log';

/** Secrets from the time before encryption (src/infra/secret.ts). */
async function encryptSecrets(k: ManagementContext): Promise<void> {
  const n = (await k.factors.encryptLegacySecrets()) + (await k.vouchers.reencrypt());
  if (n) log.info(`[secret] ${n} secrets encrypted afterwards`);
}

/** The steps of the follow-up after startup; the payload of the kind 'followup' knows exactly these. */
export const FOLLOW_UP_STEPS = [
  'geheimnisse',
  'vorschauen',
  'katalog',
  'anleitungen',
  'set_bilder',
  'kaufpreise',
  'set_numbers',
] as const;
type FollowUpStep = (typeof FOLLOW_UP_STEPS)[number];

/** The steps and their distance from startup in seconds: at startup the catalog has priority. */
const FOLLOWUP_RUNS = {
  geheimnisse: { afterSeconds: 0 },
  vorschauen: { afterSeconds: 0 },
  katalog: { afterSeconds: 10 },
  anleitungen: { afterSeconds: 15 },
  set_bilder: { afterSeconds: 45 },
  kaufpreise: { afterSeconds: 45 },
  // After the CSV sync: the repair asks Rebrickable only for numbers its CSV does not list.
  set_numbers: { afterSeconds: 120 },
} as const satisfies Record<FollowUpStep, { afterSeconds: number }>;

function runners(k: ManagementContext): Record<FollowUpStep, () => Promise<unknown>> {
  return {
    geheimnisse: () => encryptSecrets(k),
    vorschauen: () => k.catalogSync.backfillThumbnails(),
    katalog: () => k.catalogSync.syncAllMissing(),
    anleitungen: () => k.instructions.backfillInstructions(),
    set_bilder: () => k.catalogSync.reloadSetImages(),
    kaufpreise: () => k.inventory.backfillPurchasePrices(),
    set_numbers: () => k.sets.repairSetNumbers(),
  };
}

async function runFollowUp(k: ManagementContext, n: Payload<'followup'>, run?: JobRun): Promise<void> {
  checkAbort(run);
  await runners(k)[n.schritt]();
}

export { FOLLOWUP_RUNS, runFollowUp };
export type { FollowUpStep };
