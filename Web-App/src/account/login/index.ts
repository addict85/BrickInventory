/** Sign-in inside the account area: the credentials check, what follows a successful one and the
 * new-device notices. The rest of the area reaches it only through here. */
export { createLogin, type LoginServices } from './area';
export { assertLoginAllowed, type LoginResult } from './loginCheck';
export type { SignedIn, TokenRequest } from './loginFlow';
export { cleanupSignInNotices, sendSignInNotices } from './signInNotices';
