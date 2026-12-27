/** Moving holdings from a Brickset number to Rebrickable's (src/sets/setNumbers.ts): per set
 * one transaction, quantities merge, the old number stays as alias. Used by the follow-up of a
 * capture and by the one-time repair of existing data. */
import type { Database } from '../../db/database';
import { inSystemContext } from '../infra/accountContext';
import { rebrickableSetImage } from '../images';
import { log } from '../infra/log';
import { withVersion } from '../contract/setNumber';
import * as repo from './repository/setNumbers';
import { lockSetForAdd } from './repository/sets';
import { rebrickableNumber, rememberResolution, type Resolution } from './setNumbers';
import type { SetsContext } from './context';

interface RenumberOptions {
  /** Only these accounts (a capture's follow-up); otherwise every account holding the number. */
  accounts?: number[];
  /** Queue the follow-up (catalog, parts, images) for the new number; a running follow-up continues itself. */
  rework: boolean;
}

/** The wanted list sits above the sets: it registers its part of a renumbering (startup/wiring.ts),
 * which then runs over the renumbering's own connection, as the catalog sync listens to the images. */
export type AccountRenumberer = (
  db: Database,
  uid: number,
  from: string,
  to: string,
) => Promise<{ moved: number; kept: number }>;

const above = (sk: SetsContext) =>
  sk.compartments.slot('renumberAbove', () => ({ wanted: null as AccountRenumberer | null }));

export function atAccountRenumbered(sk: SetsContext, fn: AccountRenumberer): void {
  above(sk).wanted = fn;
}

type Tx = Parameters<Parameters<SetsContext['transact']>[0]>[0];

/** Every owner moves its own rows; the set row goes once nothing points at it. */
async function renumberAccount(
  t: Tx,
  uid: number,
  move: { from: string; to: string; via: Resolution['via'] },
  o: { wanted: AccountRenumberer; rework: boolean },
): Promise<void> {
  const { from, to } = move;
  const n = await t.inventory.renumberHoldings(uid, from, to);
  await repo.renumberInstructions(t.db, uid, from, to);
  const w = await o.wanted(t.db, uid, from, to);
  const a = await t.priceAlerts.renumberAlerts(uid, from, to);
  await t.inventory.dropRenumberedSet(uid, from);
  log.info(
    `[set-number] account ${uid}: ${from} renumbered to ${to} (${move.via}; sets ${n.sets}, merged ${n.merged_sets}, ` +
      `acquisitions ${n.acquisitions}, merged ${n.merged_acquisitions}, wanted ${w.moved}, alerts ${a.moved}` +
      `${w.kept || a.kept ? `; kept under ${from}: wanted ${w.kept}, alerts ${a.kept}` : ''})`,
  );
  if (o.rework && (n.sets || n.merged_sets))
    await t.jobQueue.enqueueOwn(
      'rework',
      { set_number: to, user_id: uid, kind: 'ergaenzen' },
      { userId: uid, key: `rework:${uid}:${to}`, maxAttempts: 5 },
    );
}

/** In one transaction; nothing is deleted that is not merged into the target first. Every owner moves
 * its own rows; the merged set row goes last, once nothing points at it. */
async function renumberSet(sk: SetsContext, r: Resolution, o: RenumberOptions): Promise<number[]> {
  const from = r.alias;
  const to = r.set_number;
  if (!from || from === to) return [];
  const wanted = above(sk).wanted;
  if (!wanted) throw new Error('renumbering without the wanted list: startup/wiring.ts registers it');
  const moved = await sk.transact(async t => {
    const accounts = o.accounts ?? (await repo.accountsWithNumber(t.db, t.readContract, from));
    for (const uid of [...accounts].sort((a, b) => a - b)) {
      for (const sn of [from, to].sort()) await lockSetForAdd(t.db, sn, uid);
    }
    await rememberResolution(t, r);
    await t.catalog.rememberCatalogPlaceholder(to, rebrickableSetImage(to));
    const done: number[] = [];
    for (const uid of accounts) {
      await renumberAccount(t, uid, { from, to, via: r.via }, { wanted, rework: o.rework });
      done.push(uid);
    }
    await t.finances.renumberPriceCaches(from, to);
    await t.instructions.renumberSharedInstructions(from, to);
    await t.images.renumberImageDemand(from, to);
    // Only in the system frame: under row security other accounts' holdings are invisible.
    if (!o.accounts && !(await repo.accountsWithNumber(t.db, t.readContract, from)).length)
      await t.catalog.dropCaptureRow(from);
    return done;
  });
  return moved;
}

/** A captured number Rebrickable does not list: Brickset's item numbers may name the set Rebrickable
 * lists. Only the capturing account moves; other accounts follow with their own capture or the repair. */
export async function settleCapturedNumber(sk: SetsContext, raw: string, account: number): Promise<string> {
  const sn = withVersion(raw);
  if (await sk.catalog.rebrickableListed(sn)) return sn;
  const r = await rebrickableNumber(sk, sn, () => sk.externalSources.sources.brickset.setDetails(sn));
  if (r.set_number === sn) return sn;
  await renumberSet(sk, r, { accounts: [account], rework: false });
  return r.set_number;
}

const REPAIR_STATE = 'set_number_repair';

async function repairNumber(sk: SetsContext, sn: string): Promise<'paused' | 'renumbered' | 'kept'> {
  let quotaUsedUp = false;
  const brickset = async () => {
    quotaUsedUp = !(await sk.externalSources.quotaFree('brickset')).allowed;
    return quotaUsedUp ? null : sk.externalSources.sources.brickset.setDetails(sn);
  };
  const r = await rebrickableNumber(sk, sn, brickset);
  if (r.disrupted || quotaUsedUp) {
    log.info(
      `[set-number] repair paused at ${sn}: ${quotaUsedUp ? 'Brickset daily quota used up' : 'Rebrickable did not answer'}`,
    );
    return 'paused';
  }
  if (r.ambiguous) log.warn(`[set-number] repair skipped ${sn}: ambiguous at Rebrickable`);
  if (r.set_number === sn) return 'kept';
  const accounts = await renumberSet(sk, r, { rework: true });
  log.info(`[set-number] ${sn} → ${r.set_number} for ${accounts.length} account(s); ${sn} stays findable`);
  return 'renumbered';
}

/** One-time and idempotent: numbers already settled have an alias and are no longer held. Stops at the
 * Brickset quota or when Rebrickable is disrupted, and is marked done only after a complete pass. */
export async function repairSetNumbers(sk: SetsContext): Promise<{ renumbered: number; complete: boolean }> {
  if ((await sk.jobState.readState(REPAIR_STATE)) === 'done') return { renumbered: 0, complete: true };
  // Without Rebrickable's CSV every number would look unlisted and cost an API call; the next start tries again.
  if (!(await sk.catalog.csvLoaded())) return { renumbered: 0, complete: false };
  // Without a Brickset key every number would count as checked; a key added later must still repair.
  if (!(await sk.settings.globalValue('brickset_api_key'))) return { renumbered: 0, complete: false };
  return inSystemContext('set-number repair', async () => {
    let renumbered = 0;
    let complete = true;
    for (const sn of await repo.unlistedNumbers(sk.db, sk.readContract)) {
      const step = await repairNumber(sk, sn);
      if (step === 'paused') {
        complete = false;
        break;
      }
      if (step === 'renumbered') renumbered++;
    }
    if (complete) await sk.jobState.setState(REPAIR_STATE, 'done');
    return { renumbered, complete };
  });
}
