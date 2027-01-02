// The Android app page: the sign-in QR code with its pairing, and the server certificate the app pins.
// Its own part (main.js); the device list it refreshes lives in the account (accesses.js).
import './markup.js';
import { registerActions } from '../../core/registry.js';
import { t, tText } from '../../../i18n.js';
import { errorMessage, api } from '../../generic/api.js';
import { byId, buttonBusy, operatorNote, setHtml, setTone } from '../../generic/dom.js';
import { showError } from '../../generic/messages.js';
import { html, safeUrl } from '../../core/escaping.js';
import { withStepUp } from '../../generic/confirm-prompt.js';
import { registerView } from '../../core/view-hooks.js';
import { viewState } from '../../core/view-state.js';
import { loggedInAccount } from '../../core/state.js';
import { drawQrCode } from '../../generic/qr-loader.js';
import { openAccountSection } from '../../components/account.js';
import { loadTokens, tokenDate } from './accesses.js';

const accessesState = viewState(() => ({
  // An app gets access only once its code is typed in here; a photographed QR code alone opens nothing.
  /** @type {{ id: number, timer: ReturnType<typeof setInterval> } | null} */
  pairing: null,
  // Module-wide, so a new code stops the old one's expiry counter instead of being blanked at 0.
  /** @type {ReturnType<typeof setInterval> | undefined} */
  expiry: undefined,
}));

function endPairing() {
  if (accessesState.pairing) clearInterval(accessesState.pairing.timer);
  accessesState.pairing = null;
}

/** @param {string} text @param {boolean} withField */
function showPairing(text, withField) {
  const box = byId('qr-pairing');
  if (!box) return;
  box.hidden = false;
  byId('qr-pairing-text').textContent = text;
  byId('qr-pairing-field').hidden = byId('qr-pairing-buttons').hidden = !withField;
}

async function checkPairing() {
  const k = accessesState.pairing;
  if (!k) return;
  const d = await api('GET', `/v2/auth/qr-pairing/${k.id}`);
  if (!d.success || accessesState.pairing !== k) return;
  const device = d.device || '—';
  if (d.state === 'waiting') {
    // The code is used up; otherwise only an image would remain that opens nothing anymore.
    byId('qr-code').replaceChildren();
    if (byId('qr-pairing').hidden || byId('qr-pairing-field').hidden)
      showPairing(tText('qr.pairing_question', { device: device, network: d.ip_range || '—' }), true);
  } else if (d.state === 'confirmed') showPairing(tText('qr.pairing_confirmed', { device: device }), false);
  else if (d.state === 'collected') {
    endPairing();
    byId('qr-code').replaceChildren();
    showPairing(tText('qr.pairing_done', { device: device }), false);
    loadTokens();
  } else if (d.state === 'rejected' || d.state === 'expired') {
    endPairing();
    byId('qr-code').replaceChildren();
    showPairing(tText('qr.pairing_rejected'), false);
  }
}

async function confirmQrPairing() {
  const k = accessesState.pairing;
  const field = byId('qr-pairing-code');
  if (!k || !field) return;
  const d = await api('POST', `/v2/auth/qr-pairing/${k.id}/confirm`, { code: field.value.trim() });
  field.value = '';
  if (!d.success) showError(d);
  checkPairing();
}

async function rejectQrPairing() {
  const k = accessesState.pairing;
  if (!k) return;
  await api('POST', `/v2/auth/qr-pairing/${k.id}/reject`, {});
  checkPairing();
}

/**
 * The web app's half of the short comparison: the app shows six digits it chose after scanning,
 * the server answers with the code for its own key. Matching codes in both places confirm the key.
 */
async function showCompareCode() {
  const k = accessesState.pairing;
  const field = byId('qr-compare-nonce');
  const out = byId('qr-compare-result');
  if (!k || !field || !out) return;
  const nonce = field.value.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(nonce)) {
    out.textContent = tText('qr.compare_nonce_invalid');
    return;
  }
  const d = await api('POST', `/v2/auth/qr-pairing/${k.id}/compare-code`, { nonce });
  if (!d.success) {
    out.textContent = '';
    showError(d);
    return;
  }
  out.textContent = tText('qr.compare_result', { code: `${d.code.slice(0, 3)} ${d.code.slice(3)}` });
}

// QR code via QRCode.js, loaded on first use (qr-loader.js); until then and without it the content shows as text.
/** @param {HTMLElement} container @param {string} qrData */
function drawQr(container, qrData) {
  drawQrCode(container, qrData, { width: 220, height: 220 });
}

/** @param {import('../../../../frontend-types/api').ApiResponse<'POST', '/v2/auth/qr-token'>} d the QR response @param {string | undefined} serverUrl */
function showQrHints(d, serverUrl) {
  // The lifetime from the server's response, not from the selection (unknown values get the default).
  // 0 means unlimited, null nothing chosen; a truthiness check would lump both together.
  const caFp = byId('qr-ca-fp');
  if (caFp) {
    caFp.hidden = !d.cert_sha256;
    caFp.textContent = d.cert_sha256 ? tText('qr.ca_fp', { fp: d.cert_sha256 }) : '';
  }
  const plainHint = byId('qr-tls-hint');
  if (plainHint) {
    plainHint.hidden = !/^http:\/\//i.test(serverUrl || '');
    setHtml(
      plainHint,
      plainHint.hidden
        ? ''
        : operatorNote(
            tText('qr.plain_text_hint'),
            loggedInAccount?.isAdmin ? tText('qr.plain_text_hint_admin') : null,
          ),
    );
  }
  const access = byId('qr-access-hint');
  if (access) access.textContent = accessText(d.token_days);
}

/** 0 means unlimited, null nothing chosen; a truthiness check would lump both together.
 * @param {number | null | undefined} days */
function accessText(days) {
  if (days === 0) return tText('qr.access_unlimited');
  return (days ?? 0) > 0 ? tText('qr.access_days', { n: days }) : tText('qr.access_default');
}

/** The duration comes from the server (expires_in): a fixed value would drift past the code's actual end.
 * @param {HTMLElement} hint @param {HTMLElement} container @param {number} secs */
function startQrCountdown(hint, container, secs) {
  const fmt = (/** @type {number} */ v) => `${Math.floor(v / 60)}:${(v % 60).toString().padStart(2, '0')}`;
  let left = secs;
  setTone(hint, '');
  accessesState.expiry = setInterval(() => {
    left--;
    hint.textContent = tText('qr.valid_for', { t: fmt(left) });
    if (left <= 0) {
      clearInterval(accessesState.expiry);
      hint.textContent = tText('qr.expired');
      container.replaceChildren();
    }
  }, 1000);
  hint.textContent = tText('qr.valid_for', { t: fmt(left) });
}

async function generateQrCode() {
  const btn = byId('btn-gen-qr');
  const hint = byId('qr-hint');
  const container = byId('qr-code');
  const release = buttonBusy(btn);
  try {
    // POST, because the call creates a nonce a foreign page could trigger as a GET (SameSite=lax).
    // The lifetime travels along, otherwise whoever finds a code would pick the longest one.
    const validity = byId('qr-validity')?.value || '';
    endPairing();
    clearInterval(accessesState.expiry);
    if (byId('qr-pairing')) byId('qr-pairing').hidden = true;
    // A new device access outlives the session: the server asks for a fresh proof first.
    const d = await withStepUp(proof => api('POST', '/v2/auth/qr-token', { validity, ...proof }), 'password', 'code', {
      title: tText('settings.qr.generate'),
    });
    if (!d) {
      release();
      return;
    }
    if (!d.success) {
      // Colour and the region say it is an error; a leading „Fehler:“ only repeated that.
      showQrError(hint, d.error || tText('common.unknown'));
      // A code next to an error message would look as if it still worked.
      container.replaceChildren();
      release();
      return;
    }
    // Only the server's address (APP_BASE_URL): the browser's may be a LAN address that does not exist away from home.
    const serverUrl = d.url;

    // With `fp` (the CA root's fingerprint), the app pins the certificate; with `leaf` (the server's own
    // certificate) it compares the first contact. The server only sends both to an https address.
    const qrData = JSON.stringify({
      url: serverUrl,
      token: d.token,
      ...(d.fp ? { fp: d.fp } : {}),
      ...(d.leaf ? { leaf: d.leaf } : {}),
    });
    drawQr(container, qrData);
    startQrCountdown(hint, container, Number(d.expires_in) || 300);
    accessesState.pairing = { id: d.pairing, timer: setInterval(checkPairing, 2000) };
    showQrHints(d, serverUrl);
    // Only a code with `fp` can make the app ask for the comparison.
    const compare = byId('qr-compare');
    if (compare) compare.hidden = !d.fp;
    if (byId('qr-compare-result')) byId('qr-compare-result').textContent = '';
    // After the first generation the button reads "regenerate": the one deliberate label change.
    release(tText('qr.regenerate'));
  } catch (e) {
    showQrError(hint, errorMessage(e));
    release();
  }
}

/** @param {HTMLElement} hint @param {string} text */
function showQrError(hint, text) {
  hint.textContent = text;
  setTone(hint, 'error');
}

/**
 * Without APP_BASE_URL no QR code can be made: the button says so before the password prompt, not after.
 * Only an explicit `false` locks it; an older server without the field keeps the button.
 * @param {{ pairing_available?: boolean } | null | undefined} d
 */
function showPairingAvailability(d) {
  const unavailable = d?.pairing_available === false;
  const note = byId('qr-unavailable');
  const btn = byId('btn-gen-qr');
  btn.disabled = unavailable;
  if (unavailable) {
    btn.setAttribute('aria-describedby', 'qr-unavailable');
    setHtml(
      note,
      operatorNote(tText('qr.unavailable'), loggedInAccount?.isAdmin ? tText('qr.unavailable_admin') : null),
    );
  } else btn.removeAttribute('aria-describedby');
  note.hidden = !unavailable;
}

byId('btn-gen-qr').onclick = generateQrCode;

/** The same value as `fp` in the sign-in QR code; without an internal CA only whether HTTPS applies. */
async function loadTls() {
  const target = byId('tls-surface');
  if (!target) return;
  const d = await api('GET', '/v2/settings/tls');
  showPairingAvailability(d);
  if (!d?.success) {
    setHtml(target, html`<p class="hint-paragraph">${d?.error || t('settings.error')}</p>`);
    return;
  }
  if (!d.fp) {
    setHtml(
      target,
      // Only the administrator can set up HTTPS; the README pointer means nothing to anyone else.
      html`<div class="hint-paragraph">${d.https ? tText('tls.without_ca') : operatorNote(tText('tls.without_https_user'), loggedInAccount?.isAdmin ? tText('tls.without_https') : null)}</div>
      ${d.leaf_hex ? keyToCompare(d.leaf_hex) : ''}`,
    );
    return;
  }
  setHtml(
    target,
    html`<p class="hint-paragraph">${tText('tls.hint')}</p>
    <div class="text-small">${tText('tls.subject')}: ${d.subject}<br>${tText('tls.valid_until')}: ${tokenDate(d.valid_until)}</div>
    <div class="text-small space-top-075">${tText('tls.zert_sha256')}</div>
    <code class="copy-code" id="tls-zert-sha256">${d.cert_sha256 || ''}</code>
    ${keyToCompare(d.fp_hex)}
    <div class="text-small space-top-075">${tText('tls.fp_base64')}</div>
    <code class="copy-code" id="tls-fp">${d.fp}</code>
    <div class="text-small space-top-075">${tText('tls.qr_hint')}</div>
    <div id="tls-cert-qr" class="qr-box"></div>
    <div class="space-top-075"><a class="btn btn-secondary btn-sm" href="${safeUrl(d.download)}" download>${tText('tls.download')}</a></div>`,
  );
  const qr = byId('tls-cert-qr');
  const code = certificateCode(d.fp_hex);
  if (qr && code) drawQr(qr, code);
}

/** What the app asks for when it meets a new key: under an own CA the root's, under a public one the server's.
 * @param {string | undefined} hex */
const keyToCompare = hex => html`<div class="text-small space-top-075">${tText('tls.check_code')}</div>
    <code id="tls-check-code" class="check-code">${checkCode(hex)}</code>
    <div class="text-small space-top-075">${tText('tls.fp_sha256')}</div>
    <code class="copy-code" id="tls-fp-hex">${hex}</code>`;

/**
 * The end of the key fingerprint the app asks to be typed (32 hex characters), in blocks of four:
 * "3FA2 81C0 …" is read and typed without losing one's place, unlike sixteen colon pairs.
 * @param {string | undefined} fpHex
 */
function checkCode(fpHex) {
  const hex = (fpHex || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
  return hex.length >= 32 ? (hex.slice(-32).match(/.{4}/g) ?? []).join(' ') : '';
}

/**
 * Versioned, and with all 32 bytes (a short code could be ground out); derived from `fp_hex`.
 * @param {string | undefined} fpHex
 */
function certificateCode(fpHex) {
  const hex = (fpHex || '').replace(/:/g, '').toLowerCase();
  return /^[0-9a-f]{64}$/.test(hex) ? `brickinventory-cert:v1:spki-sha256:${hex}` : null;
}

/** The Android-App page links to the device list, which lives in the account. @param {Event} [ev] */
function openDevices(ev) {
  ev?.preventDefault();
  openAccountSection('account-t-devices');
}

registerActions({ openDevices, rejectQrPairing, confirmQrPairing, showCompareCode });

registerView('app', { open: loadTls });
