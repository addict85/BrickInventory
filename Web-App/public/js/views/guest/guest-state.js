// What the guest's list and dialogs share: the share, the way to the guest API and the rows on screen.
import { viewState } from '../../core/view-state.js';
import { G } from '../../generic/dom.js';

/** @typedef {(method: string, path: string) => Promise<any>} Call */

export const guestState = viewState(() => ({
  /** @type {any} */ share: null,
  /** @type {Call} */ call: async () => ({}),
  /** @type {(r: any) => void} */ ended: () => {},
  view: '',
  page: 1,
  search: '',
  theme: '',
  sort: 'added_desc',
  /** @type {string[]} */ themes: [],
  /** @type {any[]} */ rows: [],
  total: 0,
  currency: 'CHF',
  timer: 0,
  /** Counts the list loads, so a late answer for an earlier view or search draws nothing. */
  run: 0,
  /** @type {any} */ last: null,
  bound: false,
}));

/** Local images carry their path, the rest an address: the app's tiles tell them apart. @param {string | null} src */
export const imageFields = src =>
  src?.startsWith('/') ? { image_local: src, image_url: null } : { image_local: null, image_url: src || null };

/** The charts as a chunk of their own (guest-charts.js): the lists alone need none. */
export const charts = () => import('./guest-charts.js');

export function closeGuestDialog() {
  for (const id of ['set-modal', 'setitem-modal']) G(id).classList.remove('open');
}
