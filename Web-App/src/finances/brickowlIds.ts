/** Looks up Brick Owl's numbers one by one for what its weekly lists did not name, as the catalog sync does for
 * BrickLink's. A job of its own, so the monitor shows how far it is and a refused price file does not hold it up. */
import { checkAbort, type JobContext } from '../jobQueue';
import { log } from '../infra/log';
import type { FinancesContext } from './context';
import { activePriceService } from './priceService';
import { brickowlPrices, readBrickowlState } from './priceSource/brickowl';

/** Per hourly run; Brick Owl allows 10 000 look-ups a day and 600 requests a minute. */
const LOOKUPS_PER_RUN = 200;
const LOOKUP_AGAIN_DAYS = 7;
/** Calls the look-ups leave over: one round of price files and number lists with its second try. Without them a day
 * of many new numbers would cost the prices of the whole collection. */
const KEPT_FOR_LISTS = 25;
/** The most calls one number can take (lookUp). */
const CALLS_PER_NUMBER = 2;

type Sources = FinancesContext['externalSources']['sources'];
type OpenNumber = Awaited<ReturnType<FinancesContext['bricklink']['withoutBoid']>>[number];

/** The BOIDs of one open number, asked in the order of the lists. */
async function lookUp(q: Sources, r: OpenNumber, signal: AbortSignal): Promise<string[]> {
  if (r.type === 'set') {
    const set = await q.brickowlLookup('Set', 'set_number', r.rb_id, signal);
    return set.length ? set : q.brickowlLookup('Gear', 'set_number', r.rb_id, signal);
  }
  const type = r.type === 'part' ? 'Part' : 'Minifigure';
  const own = await q.brickowlLookup(type, 'rebrickable_id', r.rb_id, signal);
  // Not looked up at BrickLink yet: the number may name another part there.
  const bl = r.bl_id ?? (r.bl_known || r.type === 'fig' ? r.rb_id : null);
  return own.length || !bl ? own : q.brickowlLookup(type, 'bl_item_no', bl, signal);
}

/** Numbers that came after the lists: a new set, a figure just added, a part of the last catalog sync. */
export async function lookUpBrickowlIds(k: FinancesContext, job: JobContext): Promise<void> {
  if (!(await k.settings.globalValue('brickowl_api_key'))) return;
  // The lists name nearly every number with one call each; before them every single number would be asked for.
  if (!(await readBrickowlState(k)).ids) return;
  const rows = await k.bricklink.withoutBoid(LOOKUP_AGAIN_DAYS, LOOKUPS_PER_RUN);
  let { remaining } = await k.externalSources.quotaStatus('brickowl');
  let found = 0,
    asked = 0;
  for (const r of rows) {
    checkAbort(job);
    remaining -= CALLS_PER_NUMBER;
    if (remaining < KEPT_FOR_LISTS) break;
    await job.progress({ done: asked, total: rows.length });
    asked++;
    const boids = await lookUp(k.externalSources.sources, r, job.signal);
    if (!boids.length) {
      await k.bricklink.boidChecked(r.type, r.rb_id);
      continue;
    }
    found++;
    const pairs = boids.map(boid => ({ id: r.rb_id, boid }));
    await k.bricklink.rememberBoIds(r.type, pairs, false);
  }
  if (rows.length) log.info(`[brickowl] ${asked} of ${rows.length} missing numbers looked up, ${found} found`);
  // A number just found makes a price available: it shall show now, not with the next hourly run.
  if (found && (await activePriceService(k)) === brickowlPrices.id) await k.jobState.advanceSchedule('prices');
}
