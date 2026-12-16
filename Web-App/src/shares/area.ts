import { bound, buildArea, type Inspect } from '../infra/area';
import * as owner from './owner';
import * as guest from './guest';
import * as views from './views';
import * as finances from './viewsFinances';
import * as wanted from './viewsWanted';
import { claimGuestBudget } from './guestBudget';
import { grantResponseImages, imageAllowedForGuest } from './imageGrants';
import { access, type SharesDependencies, type SharesContext } from './context';

export type { SharesDependencies, SharesContext } from './context';

export function createShares(a: SharesDependencies, inspect?: Inspect<SharesContext>) {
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
      guestCurrency: bound(k)(views.ownerCurrency),
      guestSets: bound(k)(views.guestSets),
      guestStats: bound(k)(views.guestStats),
      guestSetAcquisitions: bound(k)(views.guestSetAcquisitions),
      guestPartColors: bound(k)(views.guestPartColors),
      guestPartCategories: bound(k)(views.guestPartCategories),
      guestPartStats: bound(k)(views.guestPartStats),
      guestManualParts: bound(k)(views.guestManualParts),
      guestMinifigStats: bound(k)(views.guestMinifigStats),
      guestManualMinifigs: bound(k)(views.guestManualMinifigs),
      guestValuationSets: bound(k)(finances.guestValuationSets),
      guestValuationParts: bound(k)(finances.guestValuationParts),
      guestValuationMinifigs: bound(k)(finances.guestValuationMinifigs),
      guestOverview: bound(k)(finances.guestOverview),
      guestSetDetail: bound(k)(views.guestSetDetail),
      guestSetPriceHistory: bound(k)(views.guestSetPriceHistory),
      guestInstructionFile: bound(k)(views.guestInstructionFile),
      guestUploadFile: bound(k)(views.guestUploadFile),
      guestPart: bound(k)(views.guestPart),
      guestMinifig: bound(k)(views.guestMinifig),
      guestParts: bound(k)(views.guestParts),
      guestMinifigs: bound(k)(views.guestMinifigs),
      guestWanted: bound(k)(wanted.guestWanted),
      guestWantedDetail: bound(k)(wanted.guestWantedDetail),
      guestFinances: bound(k)(finances.guestFinances),
    }),
    inspect,
  );
}

export type SharesServices = ReturnType<typeof createShares>;
