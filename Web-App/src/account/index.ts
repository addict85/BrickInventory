/** The public face of the area: others import only from here, the cut below stays free. */
export { SignedIn, TokenWish } from './loginFlow';

export { OVERLAP_MS, ownAccess, tokenDigest, QR_TTL_MS } from './deviceAuth';
export { assertLoginAllowed } from './loginCheck';
export { passwordLack } from './passwordRule';
export { USERNAME_RE, emailValid, devicesNameValid, devicesNameContentValid, nameValid } from './nameRules';
export { reportLogin } from './loginLimiter';
export {
  touchMs,
  touchThrottle,
  hashSessionIds,
  sessionDigest,
  sessionIdleMs,
  sessionIdleSec,
  sessionDeadlines,
  sessionMaxDuration,
  legacySessionNames,
} from './session';

export { checkProfileChange } from './changeProfile';

export { createAccount } from './area';
export type { AccountServices } from './area';
