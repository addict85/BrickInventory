/** The public face of the area: others import only from here, the cut below stays free. */
export { SignedIn, TokenWish } from './loginFlow';

export { OVERLAP_MS, ownAccess, tokenDigest } from './deviceToken';
export { assertLoginAllowed } from './loginCheck';
export { passwordLack } from './passwordRule';
export { USERNAME_RE, emailValid, devicesNameValid, devicesNameContentValid, nameValid } from './nameRules';
export { reportLogin } from './loginLimiter';
export { QR_TTL_MS } from './qrPairing';
export { touchMs, touchThrottle } from './sessionTouch';
export { hashSessionIds, sessionDigest } from './sessionStore';
export { sessionIdleMs, sessionIdleSec, sessionDeadlines, sessionMaxDuration } from './sessionDeadline';
export { legacySessionNames } from './sessionLegacyNames';

export { checkProfileChange } from './changeProfile';

export { createAccount } from './area';
export type { AccountServices } from './area';
