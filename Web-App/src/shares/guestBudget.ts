/** A budget per share for the guest routes: the account budget (src/http/apiThrottle.ts) only knows
 * signed-in accounts, and a guest loop must neither load the server for everyone nor touch the
 * owner's own budget. Every guest session of a share draws from the same counter. */
import type { SharesContext } from './context';
import type { Guest } from './guest';

const WINDOW_MIN = 5;
/** Paging a large collection with search takes well under 100 requests in five minutes.
 * @internal only tests read it */
export const GUEST_BUDGET = 300;
/** The value curve (the finances' overview) is the expensive read: its own, much smaller budget on top.
 * @internal only tests read it */
export const GUEST_FINANCES_BUDGET = 30;

/** @returns null when allowed, otherwise the seconds until the window ends */
export async function claimGuestBudget(k: SharesContext, g: Guest, finances: boolean): Promise<number | null> {
  const all = await k.throttle.countInWindow(`share-api|${g.share}`, WINDOW_MIN);
  if (all.count > GUEST_BUDGET) return all.waitSec;
  if (!finances) return null;
  const heavy = await k.throttle.countInWindow(`share-finances|${g.share}`, WINDOW_MIN);
  return heavy.count > GUEST_FINANCES_BUDGET ? heavy.waitSec : null;
}
