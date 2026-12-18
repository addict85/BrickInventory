/** The public side of the area: everyone else imports only from here (and from http/). */
export { createShares } from './area';
export type { SharesServices, GuestViewsServices } from './area';
export { guestInfo } from './guest';
// The account area ends shares with its other accesses; startup/wiring.ts hands it this function.
export { endAllShares } from './repository/shares';
