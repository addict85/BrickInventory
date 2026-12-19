import { bound, buildArea, type Inspect } from '../infra/area';
import * as owner from './owner';
import * as guest from './guest';
import { createGuestViews } from './views';
import { claimGuestBudget } from './guestBudget';
import { grantResponseImages, imageAllowedForGuest } from './imageGrants';
import { access, type SharesDependencies, type SharesContext } from './context';

export type { SharesDependencies, SharesContext } from './context';

/** One callback per facade name, so a test can look into each facade's context. */
type InspectFacade = (facade: string) => Inspect<SharesContext> | undefined;

/** The owner's side and the guest session; what a guest reads is a facade of its own (views/). */
export function createShares(a: SharesDependencies, inspect?: InspectFacade) {
  return { shares: createSharesCore(a, inspect?.('shares')), guestViews: createGuestViews(a, inspect?.('guestViews')) };
}

function createSharesCore(a: SharesDependencies, inspect?: Inspect<SharesContext>) {
  return buildArea(
    a,
    access,
    (k: SharesContext) => ({
      listShares: bound(k)(owner.listShares),
      createShare: bound(k)(owner.createShare),
      extendShare: bound(k)(owner.extendShare),
      revokeShare: bound(k)(owner.revokeShare),
      resendShare: bound(k)(owner.resendShare),
      openShare: bound(k)(guest.openShare),
      confirmShare: bound(k)(guest.confirmShare),
      guestSession: bound(k)(guest.guestSession),
      guestBudget: bound(k)(claimGuestBudget),
      noteOpened: bound(k)(guest.noteOpened),
      grantResponseImages: bound(k)(grantResponseImages),
      imageAllowedForGuest: bound(k)(imageAllowedForGuest),
      endGuestSession: bound(k)(guest.endGuestSession),
    }),
    inspect,
  );
}

export type SharesServices = ReturnType<typeof createShares>['shares'];
export type { GuestViewsServices } from './views';
