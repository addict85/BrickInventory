import { genuine, registerActions } from '../../core/registry.js';
import { t, tRaw } from '../../../i18n.js';
import { fmtDate } from '../../generic/format.js';
import { errorMessage, api } from '../../generic/api.js';
import { ico, G, buttonBusy, operatorNote, setHtml, setTone } from '../../generic/dom.js';
import { toast, showError } from '../../generic/messages.js';
import { html, safeUrl } from '../../core/escaping.js';
import { confirmDelete, withStepUp } from '../../generic/confirm-prompt.js';
import { registerView } from '../../core/view-hooks.js';
import { viewState } from '../../core/view-state.js';
import { loggedInAccount } from '../../core/state.js';
import { drawQrCode } from '../../generic/qr-loader.js';
import { openAccountSection } from '../../components/account.js';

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
  const box = G('qr-pairing');
  if (!box) return;
  box.hidden = false;
  G('qr-pairing-text').textContent = text;
  G('qr-pairing-field').hidden = G('qr-pairing-buttons').hidden = !withField;
}

async function checkPairing() {
  const k = accessesState.pairing;
  if (!k) return;
  const d = await api('GET', `/v2/auth/qr-pairing/${k.id}`);
  if (!d.success || accessesState.pairing !== k) return;
  const device = d.device || '—';
  if (d.state === 'waiting') {
    // The code is used up; otherwise only an image would remain that opens nothing anymore.
    G('qr-code').replaceChildren();
    if (G('qr-pairing').hidden || G('qr-pairing-field').hidden)
      showPairing(tRaw('qr.pairing_question', { device: device, network: d.ip_range || '—' }), true);
  } else if (d.state === 'confirmed') showPairing(tRaw('qr.pairing_confirmed', { device: device }), false);
  else if (d.state === 'collected') {
    endPairing();
    G('qr-code').replaceChildren();
    showPairing(tRaw('qr.pairing_done', { device: device }), false);
    loadTokens();
  } else if (d.state === 'rejected' || d.state === 'expired') {
    endPairing();
    G('qr-code').replaceChildren();
    showPairing(tRaw('qr.pairing_rejected'), false);
  }
}

async function confirmQrPairing() {
  const k = accessesState.pairing;
  const field = G('qr-pairing-code');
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
  const field = G('qr-compare-nonce');
  const out = G('qr-compare-result');
  if (!k || !field || !out) return;
  const nonce = field.value.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(nonce)) {
    out.textContent = tRaw('qr.compare_nonce_invalid');
    return;
  }
  const d = await api('POST', `/v2/auth/qr-pairing/${k.id}/compare-code`, { nonce });
  if (!d.success) {
    out.textContent = '';
    showError(d);
    return;
  }
  out.textContent = tRaw('qr.compare_result', { code: `${d.code.slice(0, 3)} ${d.code.slice(3)}` });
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
  const caFp = G('qr-ca-fp');
  if (caFp) {
    caFp.hidden = !d.cert_sha256;
    caFp.textContent = d.cert_sha256 ? tRaw('qr.ca_fp', { fp: d.cert_sha256 }) : '';
  }
  const plainHint = G('qr-tls-hint');
  if (plainHint) {
    plainHint.hidden = !/^http:\/\//i.test(serverUrl || '');
    setHtml(
      plainHint,
      plainHint.hidden
        ? ''
        : operatorNote(tRaw('qr.plain_text_hint'), loggedInAccount?.isAdmin ? tRaw('qr.plain_text_hint_admin') : null),
    );
  }
  const access = G('qr-access-hint');
  if (access)
    access.textContent =
      d.token_days === 0
        ? tRaw('qr.access_unlimited')
        : (d.token_days ?? 0) > 0
          ? tRaw('qr.access_days', { n: d.token_days })
          : tRaw('qr.access_default');
}

/** The duration comes from the server (expires_in): a fixed value would drift past the code's actual end.
 * @param {HTMLElement} hint @param {HTMLElement} container @param {number} secs */
function startQrCountdown(hint, container, secs) {
  const fmt = (/** @type {number} */ v) => `${Math.floor(v / 60)}:${(v % 60).toString().padStart(2, '0')}`;
  let left = secs;
  setTone(hint, '');
  accessesState.expiry = setInterval(() => {
    left--;
    hint.textContent = tRaw('qr.valid_for', { t: fmt(left) });
    if (left <= 0) {
      clearInterval(accessesState.expiry);
      hint.textContent = tRaw('qr.expired');
      container.replaceChildren();
    }
  }, 1000);
  hint.textContent = tRaw('qr.valid_for', { t: fmt(left) });
}

async function generateQrCode() {
  const btn = G('btn-gen-qr');
  const hint = G('qr-hint');
  const container = G('qr-code');
  const release = buttonBusy(btn);
  try {
    // POST, because the call creates a nonce a foreign page could trigger as a GET (SameSite=lax).
    // The lifetime travels along, otherwise whoever finds a code would pick the longest one.
    const validity = G('qr-validity')?.value || '';
    endPairing();
    clearInterval(accessesState.expiry);
    if (G('qr-pairing')) G('qr-pairing').hidden = true;
    // A new device access outlives the session: the server asks for a fresh proof first.
    const d = await withStepUp(proof => api('POST', '/v2/auth/qr-token', { validity, ...proof }));
    if (!d) {
      release();
      return;
    }
    if (!d.success) {
      // Colour and the region say it is an error; a leading „Fehler:“ only repeated that.
      showQrError(hint, d.error || tRaw('common.unknown'));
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
    const compare = G('qr-compare');
    if (compare) compare.hidden = !d.fp;
    if (G('qr-compare-result')) G('qr-compare-result').textContent = '';
    // After the first generation the button reads "regenerate": the one deliberate label change.
    release(tRaw('qr.regenerate'));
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
  const note = G('qr-unavailable');
  const btn = G('btn-gen-qr');
  btn.disabled = unavailable;
  if (unavailable) {
    btn.setAttribute('aria-describedby', 'qr-unavailable');
    setHtml(note, operatorNote(tRaw('qr.unavailable'), loggedInAccount?.isAdmin ? tRaw('qr.unavailable_admin') : null));
  } else btn.removeAttribute('aria-describedby');
  note.hidden = !unavailable;
}

G('btn-gen-qr').onclick = generateQrCode;

// One device at a time: otherwise a lost phone meant changing the password. Sessions and tokens are both
// just "a signed-in device".

/**
 * "—" if never used: `new Date(null)` would be 1970-01-01.
 * @param {string | null | undefined} value
 */
function tokenDate(value) {
  if (!value) return '—';
  return fmtDate(value, 'datetime');
}

/** Both lists in one go; null with the first refusal, which the caller shows. */
async function signedInDevices() {
  const [tokens, sessions] = await Promise.all([
    api('GET', '/v2/settings/tokens'),
    api('GET', '/v2/settings/sessions'),
  ]);
  if (!tokens.success) return { error: tokens };
  if (!sessions.success) return { error: sessions };
  return { tokens: tokens.tokens ?? [], sessions: sessions.sessions ?? [] };
}

/** @param {boolean} current */
const currentBadge = current => (current ? html` <span class="rb ra">${tRaw('tokens.current')}</span>` : '');

/**
 * The phone's second line: last use plus a toggle for the rest. Fifteen devices with eight labelled lines
 * each filled five screens; hidden from the wide table, which shows every column anyway.
 * @param {string | null | undefined} lastUsed
 */
const deviceSummary = lastUsed =>
  html`<td class="device-summary" data-label=""><span>${tRaw('tokens.last_used_short', { when: tokenDate(lastUsed) })}</span>
      <button type="button" class="close-view" data-click="toggleDeviceDetails" data-self="1" aria-expanded="false">${tRaw('tokens.details')}</button></td>`;

/** @param {import('../../../../frontend-types/contract').BrowserSession} s @param {boolean} withNetwork */
function sessionRow(s, withNetwork) {
  const name = s.device || tRaw('tokens.kind.browser');
  return html`<tr>
      <td class="device-name"><strong>${name}</strong> <span class="rb ru">${tRaw('tokens.kind.browser')}</span>${currentBadge(s.current)}</td>
      ${deviceSummary(s.last_used)}
      <td class="device-detail">${tokenDate(s.signed_in_at)}</td>
      <td class="device-detail">${tokenDate(s.last_used)}</td>
      <td class="device-detail">${tRaw('tokens.scope.full')}</td>
      ${withNetwork ? html`<td class="device-detail">—</td>` : ''}
      <td class="device-detail">${tokenDate(s.expires_at)}</td>
      <td class="device-action">${s.current ? '' : html`<button class="btn bd btn-sm" data-click="revokeSession"${genuine()} data-arg="${s.session_id}" data-arg2="${name}" aria-label="${tRaw('confirm.btn.device_logout')}: ${name}">${ico('logout')}</button>`}</td>
    </tr>`;
}

/** Whether a copied token alone would open this access; the text says it, the colour only repeats it.
 * @param {boolean | undefined} bound */
const boundBadge = bound =>
  bound
    ? html` <span class="rb ra" title="${tRaw('tokens.bound_hint')}">${tRaw('tokens.bound')}</span>`
    : html` <span class="rb ru" title="${tRaw('tokens.unbound_hint')}">${tRaw('tokens.unbound')}</span>`;

/** @param {import('../../../../frontend-types/contract').AppToken} tk @param {boolean} withNetwork */
function tokenRow(tk, withNetwork) {
  return html`<tr>
      <td class="device-name"><strong>${tk.label || '—'}</strong> <span class="rb ru">${tRaw('tokens.kind.app')}</span>${boundBadge(tk.request_bound)}${currentBadge(tk.current)}</td>
      ${deviceSummary(tk.last_used)}
      <td class="device-detail">${tokenDate(tk.created_at)}</td>
      <td class="device-detail">${tokenDate(tk.last_used)}</td>
      <td class="device-detail">${tk.scope === 'voll' ? tRaw('tokens.scope.full') : tRaw('tokens.scope.app')}</td>
      ${withNetwork ? html`<td class="device-detail">${tk.ip_range || '—'}</td>` : ''}
      <td class="device-detail">${tk.never_expires ? tRaw('tokens.never') : tokenDate(tk.expires_at)}${tk.hard_expires_at ? html` <span class="rb ra" title="${tokenDate(tk.hard_expires_at)}">${tRaw('tokens.fixed')}</span>` : ''}</td>
      <td class="device-action">${tk.current ? '' : html`<button class="btn bd btn-sm" data-click="revokeToken"${genuine()} data-arg="${tk.token_id}" data-arg2="${tk.label || ''}" aria-label="${tRaw('confirm.btn.device_logout')}: ${tk.label || '—'}">${ico('logout')}</button>`}</td>
    </tr>`;
}

/** @param {HTMLElement} button */
function toggleDeviceDetails(button) {
  const open = !!button.closest('tr')?.classList.toggle('device-open');
  button.setAttribute('aria-expanded', String(open));
}

async function loadTokens() {
  const target = G('tokens-tbl');
  if (!target) return;
  const d = await signedInDevices();
  if (d.error) {
    setHtml(target, html`<p class="text-mut">${d.error.error || t('settings.error')}</p>`);
    return;
  }
  // This device first, then browsers and apps by last use.
  const sessions = [...d.sessions].sort((a, b) => Number(b.current) - Number(a.current));
  const tokens = [...d.tokens].sort((a, b) => Number(b.current) - Number(a.current));
  // Only app tokens bound to a network (QR pairing) have a value; a column of dashes says nothing.
  const withNetwork = tokens.some(tk => !!tk.ip_range);
  const rows = [...sessions.map(s => sessionRow(s, withNetwork)), ...tokens.map(tk => tokenRow(tk, withNetwork))];
  const onlyThis = sessions.length + tokens.length === [...sessions, ...tokens].filter(x => x.current).length;
  setHtml(
    target,
    html`${
      rows.length
        ? // In the narrower account column the table scrolls sideways: keyboard users need a stop on it.
          html`<div class="tw" tabindex="0" role="region" aria-label="${tRaw('tokens.title')}"><table class="dt dt-devices" aria-label="${tRaw('tokens.title')}"><thead><tr>
      <th>${tRaw('tokens.col.label')}</th><th class="device-summary"></th><th>${tRaw('tokens.col.created')}</th>
      <th>${tRaw('tokens.col.last_used')}</th><th>${tRaw('tokens.col.scope')}</th>${withNetwork ? html`<th>${tRaw('tokens.col.ip')}</th>` : ''}
      <th>${tRaw('tokens.col.expires')}</th><th>${tRaw('users.col.actions')}</th></tr></thead><tbody>${rows}</tbody></table></div>`
        : ''
    }
    ${onlyThis ? html`<p class="text-mut space-top-075">${tRaw('tokens.none')}</p>` : ''}`,
  );
}

/** The same value as `fp` in the sign-in QR code; without an internal CA only whether HTTPS applies. */
async function loadTls() {
  const target = G('tls-surface');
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
      html`<div class="hint-paragraph">${d.https ? tRaw('tls.without_ca') : operatorNote(tRaw('tls.without_https_user'), loggedInAccount?.isAdmin ? tRaw('tls.without_https') : null)}</div>`,
    );
    return;
  }
  setHtml(
    target,
    html`<p class="hint-paragraph">${tRaw('tls.hint')}</p>
    <div class="text-small">${tRaw('tls.subject')}: ${d.subject}<br>${tRaw('tls.valid_until')}: ${tokenDate(d.valid_until)}</div>
    <div class="text-small space-top-075">${tRaw('tls.zert_sha256')}</div>
    <code class="copy-code" id="tls-zert-sha256">${d.cert_sha256 || ''}</code>
    <div class="text-small space-top-075">${tRaw('tls.check_code')}</div>
    <code id="tls-check-code" class="check-code">${checkCode(d.fp_hex)}</code>
    <div class="text-small space-top-075">${tRaw('tls.fp_sha256')}</div>
    <code class="copy-code" id="tls-fp-hex">${d.fp_hex}</code>
    <div class="text-small space-top-075">${tRaw('tls.fp_base64')}</div>
    <code class="copy-code" id="tls-fp">${d.fp}</code>
    <div class="text-small space-top-075">${tRaw('tls.qr_hint')}</div>
    <div id="tls-cert-qr" class="qr-box"></div>
    <div class="space-top-075"><a class="btn bs btn-sm" href="${safeUrl(d.download)}" download>${tRaw('tls.download')}</a></div>`,
  );
  const qr = G('tls-cert-qr');
  const code = certificateCode(d.fp_hex);
  if (qr && code) drawQr(qr, code);
}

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

/**
 * Sign a foreign device out after a plain question: that device then needs a new login.
 * Our own access has no button here.
 * @param {string} tokenId
 * @param {string} label
 */
async function revokeToken(tokenId, label) {
  const yes = await confirmDelete(
    tRaw('tokens.revoke.title'),
    tRaw('tokens.revoke.text', { name: label || '—' }),
    'key',
    { button: 'confirm.btn.device_logout', kind: 'bp' },
  );
  if (!yes) return;
  const d = await api('DELETE', `/v2/settings/tokens/${encodeURIComponent(tokenId)}`);
  if (d.success) {
    toast(tRaw('tokens.revoked'), 'success');
    loadTokens();
  } else showError(d);
}

/**
 * A browser session of this account on another device; the own one ends with "Abmelden".
 * @param {string} sessionId
 * @param {string} label
 */
async function revokeSession(sessionId, label) {
  const yes = await confirmDelete(
    tRaw('tokens.revoke.title'),
    tRaw('tokens.revoke.text', { name: label || '—' }),
    'key',
    { button: 'confirm.btn.device_logout', kind: 'bp' },
  );
  if (!yes) return;
  const d = await api('DELETE', `/v2/settings/sessions/${encodeURIComponent(sessionId)}`);
  if (d.success) {
    toast(tRaw('tokens.revoked'), 'success');
    loadTokens();
  } else showError(d);
}

/** All remaining browser and app access in ONE request, after one question. */
async function revokeOtherTokens() {
  const d = await signedInDevices();
  if (d.error) {
    showError(d.error);
    return;
  }
  const others = [...d.tokens, ...d.sessions].filter(x => !x.current);
  const yes = await confirmDelete(
    tRaw('tokens.revoke_others.title'),
    tRaw('tokens.revoke_others.text', { n: others.length }),
    'logout',
    { button: 'confirm.btn.logout', kind: 'bp' },
  );
  if (!yes) return;
  const s = await api('POST', '/v2/settings/sessions/end-others', { accesses: true });
  if (!s.success) {
    showError(s);
    return;
  }
  toast(tRaw('tokens.revoked_n', { n: (s.accesses || 0) + (s.deleted || 0) }), 'success');
  loadTokens();
}

/** From the Android-App page, where the list used to be, to its place in the account. @param {Event} [ev] */
function openDevices(ev) {
  ev?.preventDefault();
  openAccountSection('account-t-devices');
}

// ── Register handlers with the dispatcher (see js/core/registry.js) ──────────────
// Names below are registry-exposed (index.html/connection.js/tests) — kept unchanged.
registerActions({
  loadTokens,
  openDevices,
  rejectQrPairing,
  confirmQrPairing,
  showCompareCode,
  revokeOtherTokens,
  revokeSession,
  revokeToken,
  toggleDeviceDetails,
});

registerView('app', { open: loadTls });
registerView('profile', { open: loadTokens, reload: loadTokens });
