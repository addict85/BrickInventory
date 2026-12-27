/** Credentials inside the account area: password hashing (bcrypt and argon2) with its worker pool,
 * the password rule, the start password and the throttles on sign-in and mail targets. The rest of the
 * area reaches them only through here, so the hashing can change without touching the flows. */
export { HashOverload, sizeBcrypt } from './hashLimit';
export { DUMMY_HASH, hashPassword, hashPasswordImmediately, needsNewHash, passwordFitsEvenly } from './passwordHash';
export { PASSWORD_MIN_CHARS, passwordLack, passwordTooShort } from './passwordRule';
export { moveLegacyStartPassword, removeStartPassword, writeStartPassword } from './startPassword';
export {
  MAX_ATTEMPTS,
  approveLogin,
  countThrottledAttempt,
  cleanUpLoginCounters,
  countRequest,
  dailyLimitReached,
  deleteDailyLimit,
  factorCodeLocked,
  factorCodeWrong,
  releaseThrottledSlots,
  releaseLoginSlots,
  knownLogin,
  loginAllowed,
  loginFailed,
  loginSucceeded,
  loginApprovalToken,
  reportLogin,
  reportLoginEvent,
  type LoginEvent,
  type LoginMethod,
} from './loginLimiter';
export { accountThrottled, globalThrottled, targetThrottled } from './targetThrottle';
export { confirmThrottled } from './passwordConfirmation';
export { passkeyOnlyActive } from './passkeyOnly';
