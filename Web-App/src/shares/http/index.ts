/** What routes and the app assembly take from the HTTP side of shares; the files behind it stay the area's business. */
export {
  guestCookieName,
  guestCookieOptions,
  guestCookieValue,
  guestCredential,
  guestGuard,
  type GuestRequest,
  loginOrGuest,
} from './guestGuard';
export { sendSharePage } from './sharePage';
export { shareWorkerText } from './shareWorker';
