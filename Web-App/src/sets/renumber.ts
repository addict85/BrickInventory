/** Moving holdings from a Brickset number to Rebrickable's (src/sets/setNumbers.ts): per set
 * one transaction, quantities merge, the old number stays as alias. Used by the follow-up of a
 * capture and by the one-time repair of existing data. */
import { inSystemContext } from '../infra/accountContext';
import { rebrickableSetImage } from '../images';
import { log } from '../infra/log';
import { withVersion } from '../contract/setNumber';
import * as repo from './repository/setNumbers';
import { addLockSet } from './repository/sets';
import { rebrickableNumber, rememberResolution, type Resolution } from './setNumbers';
import type { SetsContext } from './context';

export interface RenumberOptions {
  /** Only these accounts (a capture's follow-up); otherwise every account holding the number. */
  accounts?: number[];
  /** Queue the follow-up (catalog, parts, images) for the new number; a running follow-up continues itself. */
  rework: boolean;
}

/** In one transaction; nothing is deleted that is not merged into the target first. */
export async function renumberSet(sk: SetsContext, r: Resolution, o: RenumberOptions): Promise<number[]> {
  const from = r.alias;
  const to = r.set_number;
  if (!from || from === to) return [];
  const moved = await sk.transact(async t => {
    const accounts = o.accounts ?? (await repo.accountsWithNumber(t.db, from));
    for (const uid of [...accounts].sort((a, b) => a - b)) {
      for (const sn of [from, to].sort()) await addLockSet(t.db, sn, uid);
    }
    await rememberResolution(t, r);
    await t.catalog.rememberCatalogPlaceholder(to, rebrickableSetImage(to));
    const done: number[] = [];
    for (const uid of accounts) {
      const n = await repo.renumberAccount(t.db, uid, from, to);
      log.info(
        `[set-number] account ${uid}: ${from} renumbered to ${to} (${r.via}; sets ${n.sets}, merged ${n.merged_sets}, ` +
          `acquisitions ${n.acquisitions}, merged ${n.merged_acquisitions}, wanted ${n.wanted}, alerts ${n.alerts}` +
          `${n.kept_wanted || n.kept_alerts ? `; kept under ${from}: wanted ${n.kept_wanted}, alerts ${n.kept_alerts}` : ''})`,
      );
      if (o.rework && (n.sets || n.merged_sets))
        await t.jobQueue.placeOwnJobOne(
          'rework',
          { set_number: to, user_id: uid, kind: 'ergaenzen' },
          { userId: uid, key: `rework:${uid}:${to}`, maxAttempts: 5 },
        );
      done.push(uid);
    }
    await repo.renumberShared(t.db, from, to, !o.accounts);
    return done;
  });
  return moved;
}

/** A captured number Rebrickable does not list: Brickset's item numbers may name the set Rebrickable
 * lists. Only the capturing account moves; other accounts follow with their own capture or the repair. */
export async function settleCapturedNumber(sk: SetsContext, raw: string, account: number): Promise<string> {
  const sn = withVersion(raw);
  if (await repo.rebrickableListed(sk.db, sn)) return sn;
  const r = await rebrickableNumber(sk, sn, () => sk.externalSources.sources.brickset.setDetails(sn));
  if (r.set_number === sn) return sn;
  await renumberSet(sk, r, { accounts: [account], rework: false });
  return r.set_number;
}

export const REPAIR_STATE = 'set_number_repair';

/** One-time and idempotent: numbers already settled have an alias and are no longer held. Stops at the
 * Brickset quota or when Rebrickable is disrupted, and is marked done only after a complete pass. */
export async function repairSetNumbers(sk: SetsContext): Promise<{ renumbered: number; complete: boolean }> {
  if ((await sk.jobQueue.readState(REPAIR_STATE)) === 'done') return { renumbered: 0, complete: true };
  // Without Rebrickable's CSV every number would look unlisted and cost an API call; the next start tries again.
  if (!(await repo.csvLoaded(sk.db))) return { renumbered: 0, complete: false };
  // Without a Brickset key every number would count as checked; a key added later must still repair.
  if (!(await sk.settings.globalValue('brickset_api_key'))) return { renumbered: 0, complete: false };
  return inSystemContext('set-number repair', async () => {
    let renumbered = 0;
    let complete = true;
    for (const sn of await repo.unlistedNumbers(sk.db)) {
      let quotaUsedUp = false;
      const brickset = async () => {
        quotaUsedUp = !(await sk.externalSources.quotaFree('brickset')).allowed;
        return quotaUsedUp ? null : sk.externalSources.sources.brickset.setDetails(sn);
      };
      const r = await rebrickableNumber(sk, sn, brickset);
      if (r.disrupted || quotaUsedUp) {
        complete = false;
        log.info(
          `[set-number] repair paused at ${sn}: ${quotaUsedUp ? 'Brickset daily quota used up' : 'Rebrickable did not answer'}`,
        );
        break;
      }
      if (r.ambiguous) log.warn(`[set-number] repair skipped ${sn}: ambiguous at Rebrickable`);
      if (r.set_number === sn) continue;
      const accounts = await renumberSet(sk, r, { rework: true });
      log.info(`[set-number] ${sn} → ${r.set_number} for ${accounts.length} account(s); ${sn} stays findable`);
      renumbered++;
    }
    if (complete) await sk.jobQueue.setState(REPAIR_STATE, 'done');
    return { renumbered, complete };
  });
}
