/** The guest views facade: one reader per page a share's guest sees, over the owner's areas. */
import { bindAll, bound, buildArea, type Inspect } from '../../infra/area';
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
      ...bindAll(k, views, [
        'guestSets',
        'guestStats',
        'guestSetAcquisitions',
        'guestPartColors',
        'guestPartCategories',
        'guestPartStats',
        'guestManualParts',
        'guestMinifigStats',
        'guestManualMinifigs',
        'guestSetDetail',
        'guestSetPriceHistory',
        'guestInstructionFile',
        'guestUploadFile',
        'guestPart',
        'guestMinifig',
        'guestParts',
        'guestMinifigs',
      ]),
      ...bindAll(k, finances),
      ...bindAll(k, wanted),
    }),
    inspect,
  );
}

export type GuestViewsServices = ReturnType<typeof createGuestViews>;
