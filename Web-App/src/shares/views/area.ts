/** The guest views facade: one reader per page a share's guest sees, over the owner's areas. */
import { bound, buildArea, type Inspect } from '../../infra/area';
import { access, type SharesContext, type SharesDependencies } from '../context';
import * as views from './views';
import * as finances from './viewsFinances';
import * as wanted from './viewsWanted';

export function createGuestViews(a: SharesDependencies, inspect?: Inspect<SharesContext>) {
  return buildArea(
    a,
    access,
    (k: SharesContext) => ({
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

export type GuestViewsServices = ReturnType<typeof createGuestViews>;
