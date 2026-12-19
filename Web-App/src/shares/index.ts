/** The public side of the area: everyone else imports only from here (and from http/). */
export { createShares } from './area';
export type { SharesServices, GuestViewsServices } from './area';
export { guestInfo } from './guest';
// The app handoff needs only the clock and the counters, not the area: routes call it with the services.
export { handoffShare, redeemHandoff } from './handoff';
// The account area ends shares with its other accesses; startup/wiring.ts hands it this function.
export { endAllShares } from './repository/shares';
