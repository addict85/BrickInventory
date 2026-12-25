import { tText } from '../../i18n.js';
import { api } from '../generic/api.js';
import { byId } from '../generic/dom.js';
import { formError } from '../generic/form.js';
import { viewState } from '../core/view-state.js';

const mailLinkState = viewState(() => ({
  // Mail links that work signed out (admin action, login release, address change, account lock). Only the
  // button acts (POST): a mail scanner following the link would otherwise do it.
  /** @type {{ token: string, kind: 'cancel' | 'release' | 'notMe' | 'lock' } | null} */
  open: null,
}));
// Spelled out, so the dictionary check finds every key as a call.
const TEXTS = {
  cancel: () => ({
    title: tText('maillink.cancel.title'),
    text: tText('maillink.cancel.text'),
    button: tText('maillink.cancel.button'),
    ok: tText('maillink.cancel.ok'),
  }),
  release: () => ({
    title: tText('maillink.release.title'),
    text: tText('maillink.release.text'),
    button: tText('maillink.release.button'),
    ok: tText('maillink.release.ok'),
  }),
  notMe: () => ({
    title: tText('maillink.not_me.title'),
    text: tText('maillink.not_me.text'),
    button: tText('maillink.not_me.button'),
    ok: tText('maillink.not_me.ok'),
  }),
  lock: () => ({
    title: tText('maillink.lock.title'),
    text: tText('maillink.lock.text'),
    button: tText('maillink.lock.button'),
    ok: tText('maillink.lock.ok'),
  }),
};
/** @type {Record<string, 'cancel' | 'release' | 'notMe' | 'lock'>} */
const KIND_OF_PATH = {
  // German on purpose: address in mails already sent
  '/uebernahme-abbrechen': 'cancel',
  // German on purpose: address in mails already sent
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
  byId('maillink-title').textContent = t.title;
  byId('maillink-text').textContent = t.text;
  byId('btn-maillink').textContent = t.button;
  return true;
}

export const openMailLink = () => mailLinkState.open !== null;

byId('btn-maillink')?.addEventListener('click', async () => {
  if (!mailLinkState.open) return;
  const err = byId('maillink-err'),
    btn = byId('btn-maillink');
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
    formError(err, d.error || tText('settings.error'));
    return;
  }
  btn.hidden = true;
  const ok = byId('maillink-ok');
  ok.textContent = TEXTS[mailLinkState.open.kind]().ok;
  ok.hidden = false;
  mailLinkState.open = null;
});
