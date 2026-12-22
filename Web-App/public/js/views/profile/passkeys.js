import { genuine, registerActions } from '../../core/registry.js';
import { tText } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { ico, byId, operatorNote, setHtml } from '../../generic/dom.js';
import { fmtDate } from '../../generic/format.js';
import { toast, showError } from '../../generic/messages.js';
import { loggedInAccount } from '../../core/state.js';
import { html } from '../../core/escaping.js';
import { confirmDelete, withStepUp, setPasskeyFetch } from '../../generic/confirm-prompt.js';
import { registerView } from '../../core/view-hooks.js';

// Passkeys (src/factors/repository/passkeys.ts): no third-party script, the Base64URL conversion lives here.

const toBuffer = (/** @type {string} */ b64u) => {
  const b64 = b64u
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(b64u.length / 4) * 4, '=');
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer;
};
const toText = (/** @type {ArrayBuffer} */ buffer) => {
  let s = '';
  for (const b of new Uint8Array(buffer)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
/**
 * Buffers sit there as Base64url; the fields are WebAuthn's.
 * @typedef {{ id: string, type?: string, transports?: string[] }} IdJson
 * @typedef {{ challenge: string, user?: { id: string, name: string, displayName: string },
 *   excludeCredentials?: IdJson[], allowCredentials?: IdJson[], [field: string]: unknown }} OptionsJson
 */
const withIds = (/** @type {IdJson[] | null | undefined} */ list) =>
  /** @type {PublicKeyCredentialDescriptor[]} */ ((list || []).map(c => ({ ...c, id: toBuffer(c.id) })));

/** Can this browser do passkeys? (Only in a secure context, i.e. over HTTPS.) */
const passkeysPossible = () => !!(window.PublicKeyCredential && window.isSecureContext && navigator.credentials);

/** @param {OptionsJson & { user: { id: string, name: string, displayName: string } }} o */
async function createPasskey(o) {
  const c = /** @type {PublicKeyCredential} */ (
    await navigator.credentials.create({
      publicKey: /** @type {PublicKeyCredentialCreationOptions} */ ({
        ...o,
        challenge: toBuffer(o.challenge),
        user: { ...o.user, id: toBuffer(o.user.id) },
        excludeCredentials: withIds(o.excludeCredentials),
      }),
    })
  );
  const r = /** @type {AuthenticatorAttestationResponse} */ (c.response);
  return {
    id: c.id,
    rawId: toText(c.rawId),
    type: c.type,
    clientExtensionResults: c.getClientExtensionResults(),
    authenticatorAttachment: c.authenticatorAttachment ?? undefined,
    response: {
      clientDataJSON: toText(r.clientDataJSON),
      attestationObject: toText(r.attestationObject),
      transports: r.getTransports ? r.getTransports() : [],
    },
  };
}

/**
 * Get a sign-in response for `purpose`; null if cancelled.
 * @param {string} purpose
 */
async function getAssertion(purpose) {
  const o = await api('POST', '/v2/auth/passkey/login/options', { purpose: purpose });
  if (!o?.success) {
    showError(o);
    return null;
  }
  const p = /** @type {OptionsJson} */ (o.options);
  /** @type {PublicKeyCredential} */
  let c;
  try {
    c = /** @type {PublicKeyCredential} */ (
      await navigator.credentials.get({
        publicKey: /** @type {PublicKeyCredentialRequestOptions} */ ({
          ...p,
          challenge: toBuffer(p.challenge),
          allowCredentials: withIds(p.allowCredentials),
        }),
      })
    );
  } catch {
    toast(tText('pk.cancelled'), 'info');
    return null;
  }
  const r = /** @type {AuthenticatorAssertionResponse} */ (c.response);
  return {
    id: c.id,
    rawId: toText(c.rawId),
    type: c.type,
    clientExtensionResults: c.getClientExtensionResults(),
    response: {
      clientDataJSON: toText(r.clientDataJSON),
      authenticatorData: toText(r.authenticatorData),
      signature: toText(r.signature),
      ...(r.userHandle ? { userHandle: toText(r.userHandle) } : {}),
    },
  };
}

// ── Login page ─────────────────────────────────────────────────────────────

/** No password: the browser offers this site's passkeys. A passkey is a factor of its own, so this also
 * serves as "Passkey statt Code" after a refused login, even when the password above was the wrong part. */
async function passkeyLogin() {
  const answer = await getAssertion('login');
  if (!answer) return;
  const d = await api('POST', '/v2/auth/passkey/login', { response: answer });
  if (!d?.success) {
    byId('lerr').textContent = d?.error || tText('settings.error');
    byId('lerr').hidden = false;
    return;
  }
  if (cookieMissing(d)) return;
  // Startup re-reads the session (GET /auth/me) — same path as after a reload.
  location.reload();
}

/** Without the cookie, reloading would only bring back the mask, with no reason given; the notice stays put.
 * @param {{ cookie_missing?: boolean, user?: { is_admin?: boolean } }} d */
function cookieMissing(d) {
  if (!d.cookie_missing) return false;
  const h = byId('login-hint');
  setHtml(h, operatorNote(tText('auth.cookie_missing'), d.user?.is_admin ? tText('auth.cookie_missing_admin') : null));
  h.hidden = false;
  return true;
}

// ── Account ────────────────────────────────────────────────────────────────────

const area = () => byId('pk-surface');

async function loadPasskeys() {
  const f = area();
  if (!f) return;
  const d = await api('GET', '/v2/auth/passkeys');
  if (!d?.success || !Array.isArray(d.passkeys)) {
    setHtml(f, html`<div class="voucher-empty">${tText('settings.error')}</div>`);
    return;
  }
  // "Also remove all passkeys" on the password change only means something when there are some.
  const revokeRow = byId('pw-pk-row');
  if (revokeRow) revokeRow.hidden = !d.passkeys.length;
  const list = d.passkeys.length
    ? html`<div class="tw"><table class="dt" aria-label="${tText('pk.title')}"><thead><tr><th>${tText('pk.col.name')}</th><th>${tText('pk.col.created')}</th>
        <th>${tText('tokens.col.last_used')}</th><th>${tText('users.col.actions')}</th></tr></thead><tbody>${d.passkeys.map(
          p => html`<tr><td><strong>${p.name || '—'}</strong></td>
          <td>${fmtDate(p.created_at, 'datetime')}</td>
          <td>${p.last_used ? fmtDate(p.last_used, 'datetime') : '—'}</td>
          <td><button class="btn btn-danger btn-sm" data-click="deletePasskey"${genuine()} data-arg="${p.id}" data-arg2="${p.name || ''}" aria-label="${tText('common.delete')}">${ico('delete')}</button></td></tr>`,
        )}</tbody></table></div>`
    : html`<p class="hint-paragraph">${tText('pk.none')}</p>`;
  const addForm = !d.available
    ? html`<div class="text-small hint-warning">${operatorNote(tText('pk.without_domain'), loggedInAccount?.isAdmin ? tText('pk.without_domain_admin') : null)}</div>`
    : !passkeysPossible()
      ? html`<p class="text-small hint-warning">${tText('pk.browser')}</p>`
      : html`<form class="sform space-top-075 max-420" data-submit="pk-new" novalidate>
        <div class="fg"><label for="pk-name">${tText('pk.name')}</label><input type="text" id="pk-name" maxlength="60" /></div>
        <div><button type="submit" class="btn btn-primary btn-sm" id="pk-new" data-click="addPasskey"${genuine()}>${tText('pk.add')}</button></div>
      </form>`;
  setHtml(f, html`${list}${passkeyOnlyRow(d)}${addForm}`);
}

/** „Nur Passkey“: the switch is offered once a passkey exists; a stored choice without one says it rests.
 * @param {{ passkeys: unknown[], passkey_only?: boolean, passkey_only_active?: boolean }} d */
function passkeyOnlyRow(d) {
  const resting = d.passkey_only && !d.passkey_only_active;
  return html`<div class="fg space-top-075">
    <label class="row items-center gap-8 cursor-pointer"><input class="w-auto" type="checkbox" id="pk-only" data-change="setPasskeyOnly"${genuine()}${d.passkey_only ? ' checked' : ''}${d.passkeys.length || d.passkey_only ? '' : ' disabled'} aria-describedby="pk-only-hint" /> <span>${tText('pk.only.label')}</span></label>
    <p class="text-small hint-paragraph" id="pk-only-hint">${tText(resting ? 'pk.only.resting' : d.passkeys.length ? 'pk.only.hint' : 'pk.only.needs')}</p>
  </div>`;
}

async function setPasskeyOnly() {
  const box = /** @type {HTMLInputElement | null} */ (byId('pk-only'));
  if (!box) return;
  const enabled = box.checked;
  const d = await withStepUp(proof => api('PUT', '/v2/auth/passkey-only', { enabled, ...proof }));
  if (!d?.success) {
    box.checked = !enabled;
    if (d) showError(d);
    return;
  }
  toast(tText(enabled ? 'pk.only.on' : 'pk.only.off'), 'success');
  loadPasskeys();
}

async function addPasskey() {
  const o = await withStepUp(proof => api('POST', '/v2/auth/passkey/register/options', proof));
  if (!o) return;
  if (!o.success) {
    showError(o);
    return;
  }
  let answer;
  try {
    answer = await createPasskey(
      /** @type {OptionsJson & { user: { id: string, name: string, displayName: string } }} */ (o.options),
    );
  } catch {
    toast(tText('pk.cancelled'), 'info');
    return;
  }
  const d = await api('POST', '/v2/auth/passkey/register', { response: answer, name: byId('pk-name')?.value || '' });
  if (!d?.success) {
    showError(d);
    return;
  }
  toast(tText('pk.added'), 'success');
  loadPasskeys();
}

/** @param {string} id @param {string} name */
async function deletePasskey(id, name) {
  const yes = await confirmDelete(tText('pk.delete_title'), tText('pk.delete_text', { name: name || '—' }), 'key', {
    button: 'confirm.btn.remove',
    kind: 'btn-danger',
  });
  if (!yes) return;
  const d = await withStepUp(proof => api('DELETE', `/v2/auth/passkeys/${encodeURIComponent(id)}`, proof));
  if (!d) return;
  if (!d?.success) {
    showError(d);
    return;
  }
  toast(tText('pk.deleted'), 'success');
  loadPasskeys();
}

// The button on the login page only shows up where the browser can do passkeys.
{
  const k = byId('btn-passkey');
  if (k) k.hidden = !passkeysPossible();
  if (passkeysPossible()) setPasskeyFetch(() => getAssertion('second_factor'));
}

// Names below are registry-exposed (index.html/connection.js) — kept unchanged.
registerActions({ passkeyLogin, loadPasskeys, addPasskey, deletePasskey, setPasskeyOnly });

registerView('profile', { open: loadPasskeys, reload: loadPasskeys });
