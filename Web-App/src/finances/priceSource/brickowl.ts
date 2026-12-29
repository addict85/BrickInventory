/** Brick Owl answers from its daily file, which `src/finances/brickowlSync.ts` keeps in the database: no quota per
 * question, but nothing to ask before the file and the number lists are here. */
import { withVersion } from '../../contract/setNumber';
import type { FinancesContext } from '../context';
import type { PriceLeader } from '../rows';
import type { PriceQuestion, PriceSource } from './source';

/** Brick Owl's numbers or prices are not (or no longer) in the database: no answer, unlike "has no price". */
class PricesNotLoaded extends Error {}

/** Only this one item waits, for the job that looks its number up; every other price can still be asked. */
class NumberNotLookedUp extends Error {}

/** Row in run_state, written by brickowlSync.ts. */
export const BRICKOWL_STATE = 'brickowl_stand';
export interface BrickowlState {
  /** Per price file: when it was loaded completely, and when last tried. */
  loaded: Record<string, string>;
  tried: Record<string, string>;
  ids?: string;
}
export async function readBrickowlState(k: Pick<FinancesContext, 'jobState'>): Promise<BrickowlState> {
  const raw = await k.jobState.readState(BRICKOWL_STATE);
  const state = raw ? (JSON.parse(raw) as Partial<BrickowlState>) : {};
  return { ...state, loaded: state.loaded ?? {}, tried: state.tried ?? {} };
}

/** An older file says nothing about today: then the last known price stays instead of a fresh-looking copy. */
const FILE_COUNTS_DAYS = 3;

const FILE = { set: 'set', part: 'part', fig: 'minifigure' } as const;

async function loaded(k: FinancesContext, kind: keyof typeof FILE): Promise<boolean> {
  const state = await readBrickowlState(k);
  const at = Date.parse(state.loaded[FILE[kind]] ?? '');
  return !!state.ids && k.clock.now() - at < FILE_COUNTS_DAYS * 86_400_000;
}

const NO_PRICE: PriceLeader = { avg_price: 0, qty_avg_price: 0, min_price: 0, max_price: 0, total_quantity: 0 };

async function itemPrice(
  k: FinancesContext,
  item: { kind: keyof typeof FILE; number: string; blColor?: number },
  { condition, currency }: PriceQuestion,
): Promise<PriceLeader> {
  if (!(await loaded(k, item.kind))) throw new PricesNotLoaded('Brick Owl prices not loaded yet');
  const boid = await k.bricklink.priceBoid(item.kind, item.number, item.blColor ?? null);
  if (boid === null) {
    // Without a colour the part itself is known; sets and figures newer than the lists are looked up by the job.
    if (item.kind !== 'part' && (await k.bricklink.wantBoid(item.kind, item.number)))
      throw new NumberNotLookedUp(`Brick Owl's number for ${item.number} is not looked up yet`);
    return NO_PRICE;
  }
  const row = await k.boPrices.boPriceIn(boid, condition, currency);
  if (!row) return NO_PRICE;
  // A zero written now would read as "worthless" for a day; an error leaves the price as it was.
  if (row.avg_price === null || row.qty_avg_price === null) throw new Error(`no exchange rate from GBP to ${currency}`);
  return row;
}

export const brickowlPrices: PriceSource = {
  id: 'brickowl',
  name: 'Brick Owl',
  credential: 'brickowl_api_key',
  notReachable: 'Brick Owl prices not loaded yet',
  knowsOwnFigures: true,
  ready: loaded,
  quotaFree: async () => true,
  // "Unknown to BrickLink" in the catalog says nothing about Brick Owl.
  knownWithoutPrice: () => false,
  waits: e => (e instanceof PricesNotLoaded ? 'service' : e instanceof NumberNotLookedUp ? 'item' : null),
  setPrice: (k, setNumber, _guideType, q) => itemPrice(k, { kind: 'set', number: withVersion(setNumber) }, q),
  partPrice: (k, number, blColor, q) => itemPrice(k, { kind: 'part', number, blColor }, q),
  figurePrice: (k, figNumber, q) => itemPrice(k, { kind: 'fig', number: figNumber }, q),
};
