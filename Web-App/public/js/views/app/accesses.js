// The signed-in devices in the account: browser sessions and app tokens, and signing them out.
import { genuine, registerActions } from '../../core/registry.js';
import { t, tText } from '../../../i18n.js';
import { fmtDate } from '../../generic/format.js';
import { api } from '../../generic/api.js';
import { ico, byId, setHtml } from '../../generic/dom.js';
import { toast, showError } from '../../generic/messages.js';
import { html } from '../../core/escaping.js';
import { confirmDelete } from '../../generic/confirm-prompt.js';
import { registerView } from '../../core/view-hooks.js';

// One device at a time: otherwise a lost phone meant changing the password. Sessions and tokens are both
// just "a signed-in device".

/**
 * "—" if never used: `new Date(null)` would be 1970-01-01.
 * @param {string | null | undefined} value
 */
export function tokenDate(value) {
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
const currentBadge = current => (current ? html` <span class="rb ra">${tText('tokens.current')}</span>` : '');

/**
 * The phone's second line: last use plus a toggle for the rest. Fifteen devices with eight labelled lines
 * each filled five screens; hidden from the wide table, which shows every column anyway.
 * @param {string | null | undefined} lastUsed
 */
const deviceSummary = lastUsed =>
  html`<td class="device-summary" data-label=""><span>${tText('tokens.last_used_short', { when: tokenDate(lastUsed) })}</span>
      <button type="button" class="close-view" data-click="toggleDeviceDetails" data-self="1" aria-expanded="false">${tText('tokens.details')}</button></td>`;

/** @param {import('../../../../frontend-types/contract').BrowserSession} s @param {boolean} withNetwork */
function sessionRow(s, withNetwork) {
  const name = s.device || tText('tokens.kind.browser');
  return html`<tr>
      <td class="device-name"><strong>${name}</strong> <span class="rb ru">${tText('tokens.kind.browser')}</span>${currentBadge(s.current)}</td>
      ${deviceSummary(s.last_used)}
      <td class="device-detail">${tokenDate(s.signed_in_at)}</td>
      <td class="device-detail">${tokenDate(s.last_used)}</td>
      <td class="device-detail">${tText('tokens.scope.full')}</td>
      ${withNetwork ? html`<td class="device-detail">—</td>` : ''}
      <td class="device-detail">${tokenDate(s.expires_at)}</td>
      <td class="device-action">${s.current ? '' : html`<button class="btn btn-danger btn-sm" data-click="revokeSession"${genuine()} data-arg="${s.session_id}" data-arg2="${name}" aria-label="${tText('confirm.btn.device_logout')}: ${name}">${ico('logout')}</button>`}</td>
    </tr>`;
}

/** Whether a copied token alone would open this access; the text says it, the colour only repeats it.
 * @param {import('../../../../frontend-types/contract').AppToken} tk */
function boundBadge(tk) {
  if (!tk.request_bound)
    return html` <span class="rb ru" title="${tText('tokens.unbound_hint')}">${tText('tokens.unbound')}</span>`;
  if (tk.request_attested === false)
    return html` <span class="rb ru" title="${tText('tokens.unattested_hint')}">${tText('tokens.unattested')}</span>`;
  return html` <span class="rb ra" title="${tText('tokens.bound_hint')}">${tText('tokens.bound')}</span>`;
}

/** @param {import('../../../../frontend-types/contract').AppToken} tk @param {boolean} withNetwork */
function tokenRow(tk, withNetwork) {
  return html`<tr>
      <td class="device-name"><strong>${tk.label || '—'}</strong> <span class="rb ru">${tText('tokens.kind.app')}</span>${boundBadge(tk)}${currentBadge(tk.current)}</td>
      ${deviceSummary(tk.last_used)}
      <td class="device-detail">${tokenDate(tk.created_at)}</td>
      <td class="device-detail">${tokenDate(tk.last_used)}</td>
      <td class="device-detail">${tk.scope === 'voll' ? tText('tokens.scope.full') : tText('tokens.scope.app')}</td>
      ${withNetwork ? html`<td class="device-detail">${tk.ip_range || '—'}</td>` : ''}
      <td class="device-detail">${tk.never_expires ? tText('tokens.never') : tokenDate(tk.expires_at)}${tk.hard_expires_at ? html` <span class="rb ra" title="${tokenDate(tk.hard_expires_at)}">${tText('tokens.fixed')}</span>` : ''}</td>
      <td class="device-action">${tk.current ? '' : html`<button class="btn btn-danger btn-sm" data-click="revokeToken"${genuine()} data-arg="${tk.token_id}" data-arg2="${tk.label || ''}" aria-label="${tText('confirm.btn.device_logout')}: ${tk.label || '—'}">${ico('logout')}</button>`}</td>
    </tr>`;
}

/** @param {HTMLElement} button */
function toggleDeviceDetails(button) {
  const open = !!button.closest('tr')?.classList.toggle('device-open');
  button.setAttribute('aria-expanded', String(open));
}

export async function loadTokens() {
  const target = byId('tokens-tbl');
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
          html`<div class="tw" tabindex="0" role="region" aria-label="${tText('tokens.title')}"><table class="dt dt-devices" aria-label="${tText('tokens.title')}"><thead><tr>
      <th>${tText('tokens.col.label')}</th><th class="device-summary"></th><th>${tText('tokens.col.created')}</th>
      <th>${tText('tokens.col.last_used')}</th><th>${tText('tokens.col.scope')}</th>${withNetwork ? html`<th>${tText('tokens.col.ip')}</th>` : ''}
      <th>${tText('tokens.col.expires')}</th><th>${tText('users.col.actions')}</th></tr></thead><tbody>${rows}</tbody></table></div>`
        : ''
    }
    ${onlyThis ? html`<p class="text-mut space-top-075">${tText('tokens.none')}</p>` : ''}`,
  );
}

/**
 * Sign a foreign device out after a plain question: that device then needs a new login.
 * Our own access has no button here.
 * @param {string} tokenId
 * @param {string} label
 */
async function revokeToken(tokenId, label) {
  const yes = await confirmDelete(
    tText('tokens.revoke.title'),
    tText('tokens.revoke.text', { name: label || '—' }),
    'key',
    { button: 'confirm.btn.device_logout', kind: 'btn-primary' },
  );
  if (!yes) return;
  const d = await api('DELETE', `/v2/settings/tokens/${encodeURIComponent(tokenId)}`);
  if (d.success) {
    toast(tText('tokens.revoked'), 'success');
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
    tText('tokens.revoke.title'),
    tText('tokens.revoke.text', { name: label || '—' }),
    'key',
    { button: 'confirm.btn.device_logout', kind: 'btn-primary' },
  );
  if (!yes) return;
  const d = await api('DELETE', `/v2/settings/sessions/${encodeURIComponent(sessionId)}`);
  if (d.success) {
    toast(tText('tokens.revoked'), 'success');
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
    tText('tokens.revoke_others.title'),
    tText('tokens.revoke_others.text', { n: others.length }),
    'logout',
    { button: 'confirm.btn.logout', kind: 'btn-primary' },
  );
  if (!yes) return;
  const s = await api('POST', '/v2/settings/sessions/end-others', { accesses: true });
  if (!s.success) {
    showError(s);
    return;
  }
  toast(tText('tokens.revoked_n', { n: (s.accesses || 0) + (s.deleted || 0) }), 'success');
  loadTokens();
}

// ── Register handlers with the dispatcher (see js/core/registry.js) ──────────────
// Names below are registry-exposed (index.html/connection.js/tests) — kept unchanged.
registerActions({
  loadTokens,
  revokeOtherTokens,
  revokeSession,
  revokeToken,
  toggleDeviceDetails,
});

registerView('profile', { open: loadTokens, reload: loadTokens });
