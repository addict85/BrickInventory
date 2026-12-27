/** The public face of the area: others import only from here, the cut below stays free. */
export { assertLoginAllowed, type SignedIn, type TokenRequest } from './login';

export { OVERLAP_MS, ownAccess, tokenDigest, QR_TTL_MS } from './deviceAuth';
export { passwordLack, reportLogin } from './credentials';
export { USERNAME_RE, emailValid, deviceNameValid, deviceNameContentValid, nameValid } from './nameRules';
export {
  touchMs,
  touchThrottle,
  hashSessionIds,
  FunctionSessionStore,
  sessionDigest,
  sessionIdleMs,
  sessionIdleSec,
  sessionDeadlines,
  sessionMaxDuration,
  legacySessionNames,
} from './session';

export { checkProfileChange } from './accounts';

export { createAccount } from './area';
export type {
  AccountEdge,
  AccountServices,
  LoginServices,
  RegistrationServices,
  AccountAdminServices,
  AccessesServices,
} from './area';
