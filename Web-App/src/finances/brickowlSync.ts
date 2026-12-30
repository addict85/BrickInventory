/** Brick Owl's daily data: price files and number lists; numbers missing there have a job of their own
 * (brickowlIds.ts). Runs as soon as a key exists, whichever
 * service is chosen: numbers and prices are then complete when the administrator switches. */
import { BO_PRICE_FILES, type BoPriceFile } from '../externalSources';
import { checkAbort, type JobContext } from '../jobQueue';
import { errorMessage, reportError } from '../infra/error';
import { log } from '../infra/log';
import { withVersion } from '../contract/setNumber';
import type { FinancesContext } from './context';
import { activePriceService } from './priceService';
import { BRICKOWL_STATE, brickowlPrices, readBrickowlState, type BrickowlState } from './priceSource/brickowl';

const HOUR = 3600_000;
/** The file is new once a day and may be fetched six times: four files once, and one second try. */
const FILE_EVERY = 20 * HOUR;
const RETRY_AFTER = 6 * HOUR;
/** Brick Owl asks tools to keep the number lists and refresh them "occasionally". */
const IDS_EVERY = 7 * 24 * HOUR;

type Sources = FinancesContext['externalSources']['sources'];
const due = (at: string | undefined, now: number, every: number) => !(now - Date.parse(at ?? '') < every);

async function saveState(k: FinancesContext, state: BrickowlState): Promise<void> {
  await k.jobState.setState(BRICKOWL_STATE, JSON.stringify(state));
}

/** A new key gets a fresh try at once instead of waiting out the pause of the refused one. */
export async function brickowlKeyChanged(k: FinancesContext): Promise<void> {
  await saveState(k, { ...(await readBrickowlState(k)), tried: {} });
  await k.jobState.advanceSchedule('brickowl');
}

async function loadFile(k: FinancesContext, file: BoPriceFile, at: Date, signal: AbortSignal): Promise<number> {
  let rows = 0;
  for await (const block of k.externalSources.sources.brickowlPrices(file, signal)) {
    await k.boPrices.writeBoPrices(file, at, block);
    rows += block.length;
  }
  // An empty answer must not delete the prices of a whole kind.
  if (!rows) throw new Error(`Brick Owl price file ${file} holds no prices`);
  await k.boPrices.dropOlderBoPrices(file, at);
  return rows;
}

/** The lists in their order of trust: Rebrickable's number names the item itself, BrickLink's fills what is left. */
async function loadIds(k: FinancesContext, signal: AbortSignal): Promise<void> {
  const q: Sources = k.externalSources.sources;
  const pairs = async (...a: Parameters<Sources['brickowlIds']>) => await q.brickowlIds(a[0], a[1], signal);
  const sets = await pairs('Set', 'set_number');
  if (!sets.length) throw new Error('Brick Owl delivered no set numbers');
  const versioned = (list: typeof sets) => list.map(p => ({ ...p, id: withVersion(p.id) }));
  await k.bricklink.rememberBoIds('set', versioned(sets), true);
  await k.bricklink.rememberBoIds('set', versioned(await pairs('Gear', 'set_number')), false);
  for (const [type, kind] of [
    ['Part', 'part'],
    ['Minifigure', 'fig'],
  ] as const) {
    await k.bricklink.rememberBoIds(kind, await pairs(type, 'rebrickable_id'), true);
    await k.bricklink.rememberBoIdsByBlNumber(kind, await pairs(type, 'bl_item_no'));
  }
  await k.bricklink.rememberBoColors(await q.brickowlColors(signal));
  // The lists are complete: what they do not name is asked for again with the next ones, not one by one.
  await k.bricklink.boidsListed();
}

/** Every step on its own: a refused price file keeps neither the numbers nor the other files from loading. The
 * first error ends the run at its end, so the administrator sees it. */
export async function syncBrickowl(k: FinancesContext, job: JobContext): Promise<void> {
  if (!(await k.settings.globalValue('brickowl_api_key'))) return;
  // Used up is no error: nothing is marked as tried, so the first run of the next day fetches what is due.
  if ((await k.externalSources.quotaStatus('brickowl')).remaining <= 0) {
    log.info('[brickowl] daily limit reached, continuing tomorrow');
    return;
  }
  const state = await readBrickowlState(k);
  const now = k.clock.now();
  const errors: unknown[] = [];
  const step = async (name: string, isDue: boolean, work: () => Promise<void>) => {
    checkAbort(job);
    if (!isDue || !due(state.tried[name], now, RETRY_AFTER)) return;
    state.tried[name] = new Date(now).toISOString();
    await saveState(k, state);
    try {
      await work();
      delete state.tried[name];
      await saveState(k, state);
    } catch (e) {
      checkAbort(job);
      reportError(`brickowl:${name}`, e);
      errors.push(e);
    }
  };
  await step('ids', due(state.ids, now, IDS_EVERY), async () => {
    await loadIds(k, job.signal);
    state.ids = new Date(now).toISOString();
  });
  let news = 0;
  for (const [i, file] of BO_PRICE_FILES.entries()) {
    await job.progress({ done: i, total: BO_PRICE_FILES.length });
    await step(file, due(state.loaded[file], now, FILE_EVERY), async () => {
      const rows = await loadFile(k, file, new Date(now), job.signal);
      state.loaded[file] = new Date(now).toISOString();
      news++;
      log.info(`[brickowl] ${rows} prices of kind ${file} loaded`);
    });
  }
  // New prices of the chosen service shall show now, not with the next hourly run.
  if (news && (await activePriceService(k)) === brickowlPrices.id) await k.jobState.advanceSchedule('prices');
  if (errors.length) throw new Error(`Brick Owl: ${errorMessage(errors[0])}`);
}
