/** Every response carries both as a header so that the app can say who
 * has to update. Increment only on a change that breaks the counterpart. */
export const API_VERSION = 2;
export const API_MIN_APP = 2;
/** From this X-App-Api on, a client gets the English trash kinds `part` and `minifig` instead of the
 * stored `teil` and `figur`; once API_MIN_APP reaches it, everyone does (docs/adr/0005-trash-kinds-english.md). */
export const ENGLISH_TRASH_KINDS_FROM = 3;
/** From this X-App-Api on, the app sends the step-up proof when it deletes one trash entry for good; released
 * apps below it may delete without one until the sunset of compat entry trash-delete-without-step-up. */
export const TRASH_DELETE_STEP_UP_FROM = 4;
