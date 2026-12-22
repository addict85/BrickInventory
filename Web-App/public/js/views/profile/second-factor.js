import { genuine, registerActions } from '../../core/registry.js';
import { t, tText } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { ico, byId, setHtml } from '../../generic/dom.js';
import { formError } from '../../generic/form.js';
import { toast, showError } from '../../generic/messages.js';
import { html } from '../../core/escaping.js';
import { fmtDate } from '../../generic/format.js';
import { emit } from '../../core/events.js';
import { loggedInAccount } from '../../core/state.js';
import { confirmDelete, withStepUp, withAdminStepUp } from '../../generic/confirm-prompt.js';
import { registerView } from '../../core/view-hooks.js';
import { viewState } from '../../core/view-state.js';
import { drawQrCode } from '../../generic/qr-loader.js';

const secondFactorState = viewState(() => ({
  // Second factor (src/factors/secondFactor.ts): QR code, confirm, ten recovery codes once; also on the
  // login screen while an admin still has to set it up.
  mandatory: false,
  /** The setup an admin's "set up again" has already started. @type {import('../../../../frontend-types/contract').SecondFactorSetup | null} */
  started: null,
}));
const area = () => (secondFactorState.mandatory ? byId('sf-required-surface') : byId('sf-surface'));
if (typeof document !== 'undefined')
  document.addEventListener('second-factor-required', () => {
    secondFactorState.mandatory = true;
    mandatoryHint('sf_required.hint');
    const d = secondFactorState.started;
    secondFactorState.started = null;
    void (d ? showSetup(d) : loadSecondFactor());
  });

/**
 * The intro above the area: first "please set up", after the code "done, save the codes".
 * @param {string} key
 */
function mandatoryHint(key) {
  const h = byId('sf-required-hint');
  if (!h) return;
  h.dataset.i18n = key;
  h.textContent = tText(key);
}

/**
 * @param {import('../../core/escaping.js').Markup} markup
 */
function render(markup) {
  const f = area();
  if (f) setHtml(f, markup);
}
// On the login screen the buttons stack wide, same as "log out" below them.
const buttonKind = () => (secondFactorState.mandatory ? 'button-wide' : 'btn-sm');

const button = (/** @type {string} */ action, /** @type {string} */ text, kind = 'btn-secondary') =>
  html`<button type="button" class="btn ${kind} ${buttonKind()}" data-click="${action}"${genuine()}>${text}</button>`;
const row = (/** @type {import('../../core/escaping.js').SafeHtml} */ content) =>
  html`<div class="${secondFactorState.mandatory ? 'sf-buttons-wide' : 'sf-buttons'}">${content}</div>`;
const CODE_FIELD = (/** @type {string} */ label, length = 24) =>
  html`<div class="fg"><label for="sf-code">${label}</label><input type="text" id="sf-code" inputmode="numeric" autocomplete="one-time-code" maxlength="${length}" data-first-focus /></div>`;

async function loadSecondFactor() {
  if (!area()) return;
  const d = await api('GET', '/v2/auth/second-factor');
  if (!d?.success) {
    render(html`<div class="voucher-empty">${tText('settings.error')}</div>`);
    return;
  }
  if (!d.active) {
    render(html`<form class="sform max-420" data-submit="sf-start" novalidate>
      <div><button type="submit" class="btn btn-primary ${buttonKind()}" id="sf-start" data-click="setupSecondFactor"${genuine()}>${tText('sf.setup')}</button></div>
    </form>`);
    // On the login screen "set up" is the only next step.
    if (secondFactorState.mandatory) byId('sf-start')?.focus();
    return;
  }
  render(html`<p class="fs-3 space-bottom-075 no-margin-top">${ico('ok')} ${tText('sf.active', { n: d.codes_left })}</p>
    <div class="sf-buttons">
      ${button('newRecoveryCodes', tText('sf.new_codes'))}
      ${button('disableSecondFactor', tText(loggedInAccount?.isAdmin ? 'sf.new_setup' : 'sf.disable'), 'btn-danger')}
    </div>`);
}

async function setupSecondFactor() {
  const d = await withStepUp(proof => api('POST', '/v2/auth/second-factor/setup', proof));
  if (!d) return;
  if (!d?.success) {
    showError(d);
    return;
  }
  showSetup(d);
}

/** @param {import('../../../../frontend-types/contract').SecondFactorSetup} d */
function showSetup(d) {
  // Grouped for readability, in case someone types the key in by hand.
  const readable = (d.secret ?? '').replace(/(.{4})/g, '$1 ').trim();
  render(html`<form class="sform max-420" data-submit="sf-confirm" novalidate>
      <p class="fs-2 no-margin">${tText('sf.scan')}</p>
      <div id="sf-qr" class="sf-qr"></div>
      <div class="text-small">${tText('sf.manual')}<br><code class="copy-code-3" id="sf-key">${readable}</code></div>
      <div class="sf-buttons">${button('copySecondFactorKey', tText('sf.key_copy'))}<a class="btn btn-secondary ${buttonKind()}" id="sf-otpauth" hidden>${tText('sf.in_app_open')}</a></div>
      <div class="lerr" id="sf-error" role="alert" hidden></div>
      ${CODE_FIELD(tText('sf.confirm_code'), 6)}
      ${row(html`<button type="submit" class="btn btn-primary ${buttonKind()}" id="sf-confirm" data-click="confirmSecondFactor">${t('sf.confirm')}</button>
        ${secondFactorState.mandatory ? '' : button('loadSecondFactor', tText('common.cancel'))}`)}
    </form>`);
  const qr = byId('sf-qr');
  if (qr)
    drawQrCode(qr, d.otpauth ?? '', { width: 200, height: 200 }).then(drawn => {
      if (!drawn) return;
      // The library creates the canvas and image with no name; what's read aloud is their purpose.
      qr.querySelector('img')?.setAttribute('alt', tText('sf.qr_alt'));
      qr.querySelector('canvas')?.setAttribute('aria-hidden', 'true');
    });
  // On the phone you can't scan your own screen: the link opens the authenticator app directly.
  const link = /** @type {HTMLAnchorElement | null} */ (document.getElementById('sf-otpauth'));
  if (link && /^otpauth:\/\/totp\//i.test(d.otpauth ?? '')) {
    link.href = d.otpauth ?? '';
    link.hidden = false;
  }
  byId('sf-code')?.focus();
}

async function copySecondFactorKey() {
  const text = (byId('sf-key')?.textContent || '').replace(/\s+/g, '');
  try {
    await navigator.clipboard.writeText(text);
    toast(tText('sf.key_copied'), 'success');
  } catch {
    toast(tText('sf.copy_failed'), 'error');
  }
}

/** @param {string[]} codes */
function showCodes(codes) {
  if (secondFactorState.mandatory) mandatoryHint('sf_required.done');
  render(html`<div class="sform max-420">
      <p class="fs-2 no-margin"><strong>${tText('sf.codes_title')}</strong><br>${tText('sf.codes_hint')}</p>
      <pre id="sf-codes" class="recovery-codes">${codes.join('\n')}</pre>
      ${row(html`${button('copyRecoveryCodes', tText('sf.copy'))}${button('saveRecoveryCodes', tText('sf.codes_file'))}
        <button type="button" class="btn btn-primary ${buttonKind()}" id="sf-saved" data-click="${secondFactorState.mandatory ? 'secondFactorRequiredDone' : 'loadSecondFactor'}">${t('sf.codes_done')}</button>`)}
    </div>`);
  byId('sf-saved')?.focus();
}

async function confirmSecondFactor() {
  const field = byId('sf-code'),
    error = byId('sf-error');
  const code = (field?.value || '').trim();
  if (!code) {
    if (error) formError(error, tText('sf.code_empty'), ['sf-code']);
    return;
  }
  const d = await api('POST', '/v2/auth/second-factor/confirm', { code });
  if (!d?.success) {
    // At the field instead of a toast: the error belongs to the code, and a toast would still sit next to
    // "set up" after the correct code.
    if (error) {
      formError(error, d?.error || tText('settings.error'), ['sf-code']);
      field?.select?.();
    } else showError(d);
    return;
  }
  toast(tText('sf.enabled'), 'success');
  showCodes(d.codes ?? []);
}

async function newRecoveryCodes() {
  const d = await withStepUp(proof => api('POST', '/v2/auth/second-factor/codes', proof));
  if (!d) return;
  if (!d?.success) {
    showError(d);
    return;
  }
  showCodes(d.codes ?? []);
}

// An admin without a second factor may do nothing except set it up: for them, disabling is therefore
// called "set up again", and the setup starts right away in the mandatory field.
async function disableSecondFactor() {
  const isAdmin = !!loggedInAccount?.isAdmin;
  const yes = await confirmDelete(
    tText(isAdmin ? 'sf.new_setup' : 'sf.disable'),
    tText(isAdmin ? 'sf.new_setup_text' : 'sf.disable_confirm'),
    'lock',
    { button: isAdmin ? 'sf.new_setup' : 'confirm.btn.disable', kind: 'btn-danger' },
  );
  if (!yes) return;
  const d = await withStepUp(proof => api('POST', '/v2/auth/second-factor/disable', proof));
  if (!d) return;
  if (!d?.success) {
    showError(d);
    return;
  }
  toast(tText('sf.disabled'), 'success');
  if (!isAdmin) return loadSecondFactor();
  const started_ = await withStepUp(proof => api('POST', '/v2/auth/second-factor/setup', proof));
  secondFactorState.started = started_?.success ? started_ : null;
  emit('secondFactorRequired');
}

async function copyRecoveryCodes() {
  const text = byId('sf-codes')?.textContent || '';
  try {
    await navigator.clipboard.writeText(text);
    toast(tText('sf.copied'), 'success');
  } catch {
    toast(tText('sf.copy_failed'), 'error');
  }
}

/** The codes as a text file: copying alone often made them vanish from the clipboard again. */
function saveRecoveryCodes() {
  const text = byId('sf-codes')?.textContent || '';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text + '\n'], { type: 'text/plain;charset=utf-8' }));
  a.download = 'brickinventory-wiederherstellungscodes.txt';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Admin: remove an account's second factor (phone and codes lost). */
/** @param {string} uid @param {string} name */
async function resetSecondFactor(uid, name) {
  const yes = await confirmDelete(tText('sf.reset_title_name', { name }), tText('sf.reset_text', { name }), 'lock', {
    button: 'confirm.btn.reset',
    kind: 'btn-primary',
  });
  if (!yes) return;
  const d = await withAdminStepUp(proof => api('DELETE', `/v2/auth/users/${uid}/second-factor`, proof));
  if (!d) return;
  if (!d.success) {
    showError(d);
    return;
  }
  toast(
    d.effective_at
      ? tText('users.takeover_later', { time: fmtDate(d.effective_at, 'datetime') })
      : tText('sf.disabled'),
    'success',
  );
  emit('usersChanged');
}

/** Set up: reloading opens the app. */
function secondFactorRequiredDone() {
  location.reload();
}

// Names below are registry-exposed (index.html/connection.js) — kept unchanged.
registerActions({
  loadSecondFactor,
  secondFactorRequiredDone,
  setupSecondFactor,
  confirmSecondFactor,
  newRecoveryCodes,
  disableSecondFactor,
  copyRecoveryCodes,
  copySecondFactorKey,
  saveRecoveryCodes,
  resetSecondFactor,
});

// On a language change only the overview is redrawn: a setup in progress or freshly shown codes would be lost.
registerView('profile', {
  open: loadSecondFactor,
  reload: () => {
    if (!byId('sf-key') && !byId('sf-codes')) loadSecondFactor();
  },
});
