import { genuine, registerActions } from '../../core/registry.js';
import { tRaw } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { ico, G, setHtml } from '../../generic/dom.js';
import { fmtDate } from '../../generic/format.js';
import { fieldError, passwordRuleText } from '../../generic/form.js';
import { toast, showError } from '../../generic/messages.js';
import { loggedInAccount } from '../../core/state.js';
import { html, joinHtml } from '../../core/escaping.js';
import { confirmDelete, withAdminStepUp } from '../../generic/confirm-prompt.js';
import { subscribe } from '../../core/events.js';
import { frameEmpty, frameFailed, frameLoading } from '../../components/view-frame.js';
// Settings, Administration section: create, lock, unlock accounts, manage rights. Only
// administrators see it — the server checks every action itself.
/** @typedef {import('../../../../frontend-types/contract').AccountInList} Account */

// ── USER MGMT ─────────────────────────────────────────
async function loadUsers() {
  const target = G('users-tbl');
  if (target && !target.childElementCount) frameLoading(target, { kind: 'rows', count: 3 });
  const d = await api('GET', '/v2/auth/users');
  if (frameFailed(target, d, { again: 'loadUsers', keep: !target?.querySelector('.skeleton-list') })) return;
  // The name comes first: on the phone it's the card title (data-label empty). No ID column: the
  // database number helps no administrator, and every action names the account.
  setHtml(
    G('users-tbl'),
    html`<div class="tw"><table class="dt user-tbl" aria-label="${tRaw('settings.users_title')}"><thead><tr><th>${tRaw('users.col.username')}</th><th>${tRaw('users.col.role')}</th><th>${tRaw('users.col.created')}</th><th>${tRaw('users.col.actions')}</th></tr></thead><tbody>${d.users.map(
      u => html`<tr><td class="user-name" data-label=""><strong>${u.username}</strong></td>
      <td><div class="roles-cell">${role(u)}
        ${u.is_active === false ? html`<span class="rb ru">${tRaw('users.status.inactive')}</span>` : ''}
        ${u.awaiting_confirmation ? html`<span class="rb ru">${tRaw('users.status.waiting')}</span>` : ''}
        ${announced(u)}</div></td>
      <td>${fmtDate(u.created_at)}</td>
      <td>${userActions(u)}</td></tr>`,
    )}</tbody></table></div>`,
  );
  loadLog();
}
/**
 * The role as a plain chip. Granting and revoking both sit under "More" with a confirmation: a × on the
 * chip looked like removing a filter, not like taking away rights.
 * @param {Account} u
 */
function role(u) {
  return u.is_admin
    ? html`<span class="rb rv">${tRaw('users.role.admin')}</span>`
    : html`<span class="rb ru">${tRaw('users.role.user')}</span>`;
}
/** @type {Record<string, () => string>} */
const ANNOUNCED = {
  password: () => tRaw('users.announced.password'),
  second_factor: () => tRaw('users.announced.second_factor'),
  deactivate: () => tRaw('users.announced.deactivate'),
  revoke_role: () => tRaw('users.announced.role_revoke'),
  delete: () => tRaw('users.announced.delete'),
};
/**
 * What is announced on an account (24 h): the other administrators should see it, not only learn of it
 * by mail. One button takes back the caller's own announcements; the server leaves others' in place.
 * @param {Account} u
 */
function announced(u) {
  const list = u.announced ?? [];
  if (!list.length) return '';
  return html`${list.map(
    a =>
      html`<span class="rb ru">${tRaw('users.announced', { was: (ANNOUNCED[a.type] || (() => a.type))(), time: fmtDate(a.effective_at, 'datetime') })}</span>`,
  )}${userButton(u, 'bs', 'withdrawAnnounced', 'refresh', 'users.action.withdraw', 'users.action.withdraw_title', u.username)}`;
}
/** The response to an administrator action: announced (deletion, administrator account) or immediate.
 *  @param {{ effective_at?: string }} d @param {string} immediate */
const reportResult = (d, immediate) =>
  toast(
    d.effective_at ? tRaw('users.takeover_later', { time: fmtDate(d.effective_at, 'datetime') }) : immediate,
    'success',
  );
// Written out rather than assembled, so each key can be found by searching.
/** @type {Record<string, () => string>} */
const ACTIONS = {
  account_created: () => tRaw('users.action.account_created'),
  settings_changed: () => tRaw('users.action.settings_changed'),
  password_set: () => tRaw('users.action.password_set'),
  second_factor_removed: () => tRaw('users.action.second_factor_removed'),
  admin_appointed: () => tRaw('users.action.admin_appointed'),
  admin_revoked: () => tRaw('users.action.admin_revoked'),
  account_deleted: () => tRaw('users.action.account_deleted'),
  account_deactivated: () => tRaw('users.action.account_deactivated'),
  account_reactivated: () => tRaw('users.action.account_reactivated'),
  account_unlocked: () => tRaw('users.action.account_unlocked'),
  voucher_plaintext: () => tRaw('users.action.voucher_plain_text'),
  voucher_pdf: () => tRaw('users.action.voucher_pdf'),
  voucher_export: () => tRaw('users.action.voucher_export'),
  takeover_announced: () => tRaw('users.action.takeover_announced'),
  takeover_cancelled: () => tRaw('users.action.takeover_cancelled'),
  account_locked: () => tRaw('users.action.account_locked'),
  new_device_unmailed: () => tRaw('users.action.new_device_unmailed'),
};
/** Who changed what on which other account — the most recent entries. */
async function loadLog() {
  const target = G('vw-log');
  const d = await api('GET', '/v2/admin/audit-log');
  if (frameFailed(target, d, { again: 'loadUsers', keep: !!target?.querySelector('table') })) return;
  const entries = d.entries || [];
  if (!entries.length) {
    frameEmpty(target, { ico: 'list', titleKey: 'users.log.empty', compact: true });
    return;
  }
  setHtml(
    target,
    html`<div class="tw"><table class="dt" aria-label="${tRaw('users.log')}"><thead><tr><th>${tRaw('users.log.time')}</th><th>${tRaw('users.log.admin')}</th><th>${tRaw('users.log.action')}</th><th>${tRaw('users.log.account')}</th></tr></thead><tbody>${entries.map(
      e => html`<tr><td>${fmtDate(String(e.occurred_at), 'datetime')}</td><td>${e.admin_name || '—'}</td>
      <td>${(ACTIONS[String(e.action)] || (() => String(e.action)))()}${e.details ? html`: ${e.details}` : ''}</td><td>${e.target_name || '#' + e.target_id}</td></tr>`,
    )}</tbody></table></div>`,
  );
}
/**
 * The own account's row says so (the server refuses anyway); rare actions sit behind "More".
 * @param {Account} u
 */
function userActions(u) {
  if (loggedInAccount && u.id === loggedInAccount.id)
    return html`<span class="text-small">${tRaw('users.self')}</span>`;
  const rare = joinHtml([
    userButton(
      u,
      'bs',
      'toggleActive',
      u.is_active === false ? 'ok' : 'pause',
      u.is_active === false ? 'users.action.activate' : 'users.action.deactivate',
      u.is_active === false ? 'users.action.activate_title' : 'users.action.deactivate_title',
      u.is_active === false ? 0 : 1,
      u.username,
    ),
    u.second_factor
      ? userButton(u, 'bs', 'resetSecondFactor', 'lock', 'users.action.2fa', 'sf.reset_title', u.username)
      : '',
    // Not against your own account (userActions() returns early), which also covers the last
    // administrator: only administrators see this list. The server checks both.
    u.is_admin
      ? userButton(
          u,
          'bs',
          'toggleAdmin',
          'close',
          'users.action.revoke_admin',
          'users.action.revoke_admin_title',
          1,
          u.username,
        )
      : userButton(
          u,
          'bs',
          'toggleAdmin',
          'plus',
          'users.action.make_admin',
          'users.action.make_admin_title',
          0,
          u.username,
        ),
    userButton(u, 'bd', 'delUser', 'delete', 'common.delete', 'users.action.delete_title', u.username),
  ]);
  return html`<div class="user-actions">
    ${u.awaiting_confirmation ? userButton(u, 'bp', 'unlockAccount', 'ok', 'users.action.unlock', 'users.action.unlock_title', u.username) : ''}
    ${userButton(u, 'bs', 'openRpw', 'key', 'users.action.password', 'users.pw_reset_title', u.username)}
    <details class="more-menu v-more"><summary class="btn bs btn-sm" aria-label="${tRaw('users.more', { name: u.username })}">${ico('menu')}<span>${tRaw('users.more_short')}</span></summary>
      <div class="more-list">${rare}</div></details>
  </div>`;
}

// The table's scroll box cuts off a menu that opens below the last rows: it opens upwards there.
G('users-tbl')?.addEventListener(
  'toggle',
  e => {
    const menu = e.target;
    if (!(menu instanceof HTMLDetailsElement) || !menu.open || !menu.classList.contains('v-more')) return;
    menu.classList.remove('open-up');
    const list = menu.querySelector('.more-list');
    const box = menu.closest('.tw');
    if (list && box && list.getBoundingClientRect().bottom > box.getBoundingClientRect().bottom)
      menu.classList.add('open-up');
  },
  true,
);

/**
 * A button of the user table: icon and word visible, the longer description as a tooltip,
 * the account's name in there for screen readers.
 * @param {Account} u
 * @param {string} kind
 * @param {string} click
 * @param {string} icon
 * @param {string} wordKey
 * @param {string} titleKey
 * @param {unknown} [arg2]
 * @param {unknown} [arg3]
 */
function userButton(u, kind, click, icon, wordKey, titleKey, arg2, arg3) {
  const word = tRaw(wordKey),
    title = tRaw(titleKey);
  return html`${html`<button type="button" class="btn ${kind} btn-sm" data-click="${click}"${genuine()} data-arg="${u.id}"`}${html`${arg2 !== undefined ? html` data-arg2="${String(arg2)}"` : ''}`}${html`${arg3 !== undefined ? html` data-arg3="${String(arg3)}"` : ''} title="${title}"`}${html` aria-label="${`${word}: ${u.username}`}">${ico(icon)}<span>${word}</span></button>`}`;
}
/**
 * The message takes the place of the rule hint below it: together they'd say the same thing twice.
 * @param {string} id @param {string | null} text
 */
function ruleError(id, text) {
  fieldError(id, text || '');
  const rule = G(`${id}-rule`);
  if (!rule) return;
  rule.hidden = !!text;
  G(id).addEventListener('input', () => (rule.hidden = false), { once: true });
}
G('btn-cu').onclick = async () => {
  const n = G('nu-n').value.trim(),
    p = G('nu-p').value,
    a = G('nu-a').checked;
  // The rules before the request, all at once and each on its own field; the name, reported last, gets focus.
  const nameError =
    n && /^[A-Za-z0-9_.-]{3,32}$/.test(n) ? '' : tRaw(n ? 'users.name_rule_error' : 'users.name_missing');
  const pwError = p ? passwordRuleText(p) : tRaw('users.pw_missing');
  ruleError('nu-p', pwError);
  ruleError('nu-n', nameError);
  if (nameError || pwError) return;
  const d = await withAdminStepUp(proof =>
    api('POST', '/v2/auth/users', { username: n, password: p, is_admin: a, ...proof }),
  );
  if (!d) return;
  if (d.success) {
    toast(tRaw('users.created', { name: n }), 'success');
    G('nu-n').value = G('nu-p').value = '';
    G('nu-a').checked = false;
    loadUsers();
  } else showError(d);
};
/** The server's password refusals belong to the field, not into a toast that vanishes. */
const PW_CODES = new Set(['password_too_short', 'password_too_long', 'password_too_common']);
/**
 * @param {string} uid
 * @param {string} name
 */
function openRpw(uid, name) {
  G('rpw-uid').value = uid;
  G('rpw-uid').dataset.name = name || '';
  G('rpw-v').value = '';
  ruleError('rpw-v', '');
  G('pw-tit').textContent = name ? tRaw('users.pw_reset_title_name', { name }) : tRaw('users.pw_reset_title');
  G('pw-modal').classList.add('open');
}
G('btn-rpw').onclick = async () => {
  const newPw = G('rpw-v').value;
  const rule = passwordRuleText(newPw);
  ruleError('rpw-v', rule);
  if (rule) return;
  const uid = G('rpw-uid').value;
  const d = await withAdminStepUp(proof => api('PUT', `/v2/auth/users/${uid}/password`, { password: newPw, ...proof }));
  if (!d) return;
  if (!d.success && PW_CODES.has(String(d.code))) {
    ruleError('rpw-v', d.error || tRaw('settings.error'));
    return;
  }
  if (d.success) {
    toast(
      d.effective_at
        ? tRaw('users.takeover_later', { time: fmtDate(d.effective_at, 'datetime') })
        : tRaw('users.pw_reset'),
      'success',
    );
    G('pw-modal').classList.remove('open');
  } else showError(d);
};
/**
 * @param {string} uid
 * @param {string | number | boolean} isAdmin
 * @param {string} name
 */
async function toggleAdmin(uid, isAdmin, name) {
  // isAdmin is a string from data-arg: `!"0"` is false, so toggling would ALWAYS land on "not admin".
  const cur = isAdmin === true || isAdmin === 1 || isAdmin === '1';
  // The dialog names the account: the buttons look the same in every row.
  const title = tRaw(cur ? 'users.role_title_revoke' : 'users.role_title_give', { name });
  const yes = await confirmDelete(title, tRaw('users.admin_confirm_text'), 'lock', {
    button: 'confirm.btn.role_change',
    kind: 'bp',
  });
  if (!yes) return;
  const d = await withAdminStepUp(proof => api('PUT', `/v2/auth/users/${uid}/admin`, { is_admin: !cur, ...proof }));
  if (!d) return;
  if (d.success) {
    reportResult(d, tRaw('users.role_changed'));
    loadUsers();
  } else showError(d);
}
/**
 * Deactivating signs the account out on every device; the data stays.
 * @param {string} uid
 * @param {string} active
 * @param {string} name
 */
async function toggleActive(uid, active, name) {
  const isActive = String(active) === '1';
  const yes = await confirmDelete(
    tRaw(isActive ? 'users.deactivate_title' : 'users.activate_title', { name }),
    tRaw('users.admin_confirm_text'),
    'lock',
    { button: isActive ? 'confirm.btn.deactivate' : 'confirm.btn.activate', kind: 'bp' },
  );
  if (!yes) return;
  const d = await withAdminStepUp(proof =>
    api('PUT', `/v2/auth/users/${uid}/active`, { is_active: !isActive, ...proof }),
  );
  if (!d) return;
  if (d.success) {
    reportResult(d, tRaw(isActive ? 'users.deactivated' : 'users.activated'));
    loadUsers();
  } else showError(d);
}
/**
 * @param {string} uid
 * @param {string} name
 */
async function unlockAccount(uid, name) {
  const yes = await confirmDelete(tRaw('users.unlock_title', { name }), tRaw('users.unlock_text', { name }), 'ok', {
    button: 'confirm.btn.unlock',
    kind: 'bp',
  });
  if (!yes) return;
  const d = await withAdminStepUp(proof => api('PUT', `/v2/auth/users/${uid}/approve`, proof));
  if (!d) return;
  if (d.success) {
    toast(tRaw('users.unlocked', { name }), 'success');
    loadUsers();
  } else showError(d);
}
/**
 * @param {string} uid
 * @param {string} name
 */
async function delUser(uid, name) {
  const yes = await confirmDelete(tRaw('users.delete.title', { name }), tRaw('users.delete.text'), 'profile', {
    button: 'confirm.btn.account_name_delete',
    values: { name },
    kind: 'bd',
  });
  if (!yes) return;
  const d = await withAdminStepUp(proof => api('DELETE', `/v2/auth/users/${uid}`, proof));
  if (!d) return;
  if (d.success) {
    reportResult(d, tRaw('users.deleted', { name }));
    loadUsers();
  } else showError(d);
}

/**
 * @param {string} uid
 * @param {string} name
 */
async function withdrawAnnounced(uid, name) {
  const d = await withAdminStepUp(proof => api('DELETE', `/v2/auth/users/${uid}/announced`, proof));
  if (!d) return;
  if (!d.success) {
    showError(d);
    return;
  }
  toast(tRaw(d.withdrawn ? 'users.withdrawn' : 'users.withdraw_none', { name }), d.withdrawn ? 'success' : 'info');
  loadUsers();
}

function closePwModal() {
  G('pw-modal')?.classList.remove('open');
}

registerActions({
  loadUsers,
  closePwModal,
  delUser,
  unlockAccount,
  openRpw,
  toggleAdmin,
  toggleActive,
  withdrawAnnounced,
});

subscribe('usersChanged', () => loadUsers());
