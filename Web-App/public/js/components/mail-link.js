import { tRaw } from '../../i18n.js';
import { api } from '../generic/api.js';
import { G } from '../generic/dom.js';
import { formError } from '../generic/form.js';
import { viewState } from '../core/view-state.js';

const mailLinkState = viewState(() => ({
  // Links from emails that work without being logged in: cancel an announced admin action
  // (server: src/account/admin/adminActions.ts), release a login past the daily limit
  // (src/account/credentials/loginLimiter.ts), take back an address change (src/account/accounts/changeProfile.ts) and lock
  // the account after a password or second-factor change (src/account/accountLock.ts).
  // Only the button acts (POST): a mail provider's link scanner would otherwise do it by itself.
  /** @type {{ token: string, kind: 'cancel' | 'release' | 'notMe' | 'lock' } | null} */
  open: null,
}));
// Spelled out, so the dictionary check finds every key as a call.
const TEXTS = {
  cancel: () => ({
    title: tRaw('maillink.cancel.title'),
    text: tRaw('maillink.cancel.text'),
    button: tRaw('maillink.cancel.button'),
    ok: tRaw('maillink.cancel.ok'),
  }),
  release: () => ({
    title: tRaw('maillink.release.title'),
    text: tRaw('maillink.release.text'),
    button: tRaw('maillink.release.button'),
    ok: tRaw('maillink.release.ok'),
  }),
  notMe: () => ({
    title: tRaw('maillink.not_me.title'),
    text: tRaw('maillink.not_me.text'),
    button: tRaw('maillink.not_me.button'),
    ok: tRaw('maillink.not_me.ok'),
  }),
  lock: () => ({
    title: tRaw('maillink.lock.title'),
    text: tRaw('maillink.lock.text'),
    button: tRaw('maillink.lock.button'),
    ok: tRaw('maillink.lock.ok'),
  }),
};
/** @type {Record<string, 'cancel' | 'release' | 'notMe' | 'lock'>} */
const KIND_OF_PATH = {
  // biome-ignore lint/plugin/german-names: address in mails already sent
  '/uebernahme-abbrechen': 'cancel',
  // biome-ignore lint/plugin/german-names: address in mails already sent
  '/anmeldung-freigeben': 'release',
  '/email-nicht-ich': 'notMe',
  '/konto-sperren': 'lock',
};

/**
 * Fills the panel when the path is a link from an email.
 * @param {string} token @param {string} path
 * @returns {boolean}
 */
export function acceptMailLink(token, path) {
  const kind = KIND_OF_PATH[path] ?? null;
  if (!kind) return false;
  mailLinkState.open = { token, kind };
  const t = TEXTS[kind]();
  G('maillink-title').textContent = t.title;
  G('maillink-text').textContent = t.text;
  G('btn-maillink').textContent = t.button;
  return true;
}

export const openMailLink = () => mailLinkState.open !== null;

G('btn-maillink')?.addEventListener('click', async () => {
  if (!mailLinkState.open) return;
  const err = G('maillink-err'),
    btn = G('btn-maillink');
  formError(err, '');
  btn.disabled = true;
  const body = { token: mailLinkState.open.token };
  const d =
    mailLinkState.open.kind === 'cancel'
      ? await api('POST', '/v2/auth/cancel-takeover', body)
      : mailLinkState.open.kind === 'release'
        ? await api('POST', '/v2/auth/approve-login', body)
        : mailLinkState.open.kind === 'lock'
          ? await api('POST', '/v2/auth/lock-account', body)
          : await api('POST', '/v2/auth/email-not-me', body);
  btn.disabled = false;
  if (!d.success) {
    formError(err, d.error || tRaw('settings.error'));
    return;
  }
  btn.hidden = true;
  const ok = G('maillink-ok');
  ok.textContent = TEXTS[mailLinkState.open.kind]().ok;
  ok.hidden = false;
  mailLinkState.open = null;
});
