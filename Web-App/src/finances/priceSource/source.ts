/** What a price service has to offer. The price layer, the nightly run and the job for missing prices know only this;
 * a further service is one more file beside this one and one more line in `src/finances/priceService.ts`. */
import type { CatalogEntry } from '../../catalog';
import type { FinancesContext } from '../context';
import type { PriceLeader, PriceService } from '../rows';

/** One question: which condition, in which currency. */
export interface PriceQuestion {
  condition: string;
  currency: string;
}

/** Why there is no answer now: the whole service, or this one item. The last known price stays in both cases. */
type Waits = 'service' | 'item';

export interface PriceSource {
  /** Under this name every price is stored; changing it would orphan them. */
  readonly id: PriceService;
  /** The name in the log and in messages. */
  readonly name: string;
  /** The global setting without which the service cannot be asked at all. */
  readonly credential: 'bricklink_consumer_key' | 'brickowl_api_key';
  /** How the log says that nothing can be asked at the moment. */
  readonly notReachable: string;
  /** Whether a figure has its own price under Rebrickable's number; otherwise the sum of its parts stands in. */
  readonly knowsOwnFigures: boolean;

  /** Whether questions about this kind make sense yet. */
  ready(k: FinancesContext, kind: 'set' | 'part'): Promise<boolean>;
  quotaFree(k: FinancesContext): Promise<boolean>;
  /** The catalog already says that this service has no price for the item: then nothing is asked. */
  knownWithoutPrice(row: CatalogEntry | null, now: number): boolean;
  /** null: a real error, to be reported. */
  waits(e: unknown): Waits | null;

  /** @param guideType sales or offers, where the service tells them apart */
  setPrice(k: FinancesContext, setNumber: string, guideType: string, q: PriceQuestion): Promise<PriceLeader | null>;
  /** @param number BrickLink's part number; @param blColor BrickLink's colour, 0 for none */
  partPrice(k: FinancesContext, number: string, blColor: number, q: PriceQuestion): Promise<PriceLeader | null>;
  figurePrice(k: FinancesContext, figNumber: string, q: PriceQuestion): Promise<PriceLeader | null>;
}
