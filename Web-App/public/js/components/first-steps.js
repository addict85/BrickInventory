// The first steps on an empty collection, the same three as in the app (GalleryFirstSteps.kt): the
// Rebrickable key for an administrator, the first set and the Android app. It goes away with the first set.
import { tText } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { loggedInAccount, settingsSnapshot } from '../core/state.js';
import { isGuest } from '../core/share-mode.js';
import { api } from '../generic/api.js';
import { byId, ico, operatorNote, setHtml } from '../generic/dom.js';

/** A placeholder in the empty state; showFirstSteps() fills it once the account's state is known. */
export const firstStepsSlot = () =>
  isGuest() ? '' : html`<section class="first-steps" id="first-steps" hidden></section>`;

/**
 * One row: done with a check mark, open with its way there. @param {string} key @param {boolean} done
 * @param {import('../core/escaping.js').Markup | string} [action]
 */
const step = (key, done, action = '') =>
  html`<li class="first-step${done ? ' first-step-done' : ''}">${done ? html`<span class="first-step-mark" aria-hidden="true">${ico('ok')}</span><span>${tText(key)}</span><span class="vh">${tText('first_steps.done')}</span>` : html`<span>${tText(key)}</span>${action}`}</li>`;

export async function showFirstSteps() {
  const slot = byId('first-steps');
  if (!slot) return;
  const admin = !!loggedInAccount?.isAdmin;
  // The settings may still be on their way when the empty collection draws: then ask for them here.
  const settings = admin && !settingsSnapshot ? (await api('GET', '/v2/settings/raw'))?.settings : settingsSnapshot;
  const keyDone = !!String(settings?.rebrickable_api_key || '').trim();
  // Any device access counts: the app pairs through a token, and the list is the account's own.
  // Without APP_BASE_URL there is no QR code: the step says so instead of leading to a dead end.
  const [tokens, tls] = await Promise.all([api('GET', '/v2/settings/tokens'), api('GET', '/v2/settings/tls')]);
  const paired = !!(tokens?.success && tokens.tokens?.length);
  const pairable = tls?.pairing_available !== false;
  if (!byId('first-steps')) return;
  const pairWay = pairable
    ? html` <button type="button" class="text-button" data-click="openView" data-arg="app">${tText('first_steps.pair_action')}</button>`
    : html` <span class="text-mut first-step-unavailable">${operatorNote(tText('first_steps.pair_unavailable'), admin ? tText('qr.unavailable_admin') : null)}</span>`;
  setHtml(
    slot,
    html`<h3 class="first-steps-title">${tText('first_steps.title')}</h3><ol class="first-steps-list">
      ${admin ? step('first_steps.key', keyDone, html` <button type="button" class="text-button" data-click="openRbHint">${tText('first_steps.key_action')}</button>`) : ''}
      ${step('first_steps.first_set', false, html` <button type="button" class="text-button" data-click="openCapture" data-arg="set">${tText('first_steps.first_set_action')}</button>`)}
      ${step('first_steps.pair', paired, pairWay)}
    </ol>`,
  );
  slot.hidden = false;
}
