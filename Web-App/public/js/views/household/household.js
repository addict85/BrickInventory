// Its own part (main.js): the page's markup first, so the fields exist when this module runs.
import './markup.js';
import { genuine, registerActions } from '../../core/registry.js';
import { t, tText } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { byId, setHtml } from '../../generic/dom.js';
import { toast, showError } from '../../generic/messages.js';
import { fieldError, responseError } from '../../generic/form.js';
import { html, joinHtml } from '../../core/escaping.js';
import { confirmDelete, withStepUp } from '../../generic/confirm-prompt.js';
import { registerView } from '../../core/view-hooks.js';
import { subscribe } from '../../core/events.js';
// Settings, section household: invite, join, unlink. An account then sees the inventories of the
// linked accounts; the rules for it live in the server (src/household).

/**
 * Only the box for the own role: a button the server always rejects is worse than none.
 * @internal the settings test drives it through moduleWindow()
 */
export async function loadHousehold() {
  const d = await api('GET', '/v2/settings/household');
  if (!d?.success) return;
  renderHousehold(d);
}

/**
 * Parents and sub-accounts are separate sections, because an account can be both.
 * @param {import('../../../../frontend-types/contract').HouseholdStatusResponse} d
 */
function renderHousehold(d) {
  const stateEl = byId('household-state');
  const inviteEl = byId('household-invite-box');
  const redeemEl = byId('household-redeem-box');
  if (!stateEl) return;

  // A grid with rows as display:contents: names and buttons share two columns; the icon marks accounts.
  const list = (
    /** @type {{ id: number, username?: string | null, via?: string | null }[]} */ entries,
    /** @type {(a: { id: number, username?: string | null, via?: string | null }) => import('../../core/escaping.js').SafeHtml} */ action,
  ) =>
    html`<ul class="household-list">${entries.map(
      a => html`<li class="contents">
      <span class="household-name"><svg class="ico" aria-hidden="true"><use href="#i-profile"/></svg>${a.username}</span>
      <span class="household-action">${action(a)}</span>
    </li>`,
    )}</ul>`;

  const parts = [];
  const parent = d.parents || (d.linked_to ? [d.linked_to] : []);
  if (parent.length) {
    parts.push(
      html`<div>${tText('household.state_parents', { n: parent.length })}${list(
        parent,
        a =>
          html`<button class="btn btn-secondary btn-sm" data-click="unlinkFromParent"${genuine()} data-arg="${a.id}" data-arg2="${a.username || ''}">${t('household.unlink_self')}</button>`,
      )}</div>`,
    );
  }
  if (d.sub_accounts?.length) {
    parts.push(
      html`${parent.length ? html`<div class="space-top-06">` : html`<div>`}${tText('household.state_main', { n: d.sub_accounts.length })}${list(
        d.sub_accounts,
        a =>
          html`<button class="btn btn-secondary btn-sm" data-click="unlinkHousehold"${genuine()} data-arg="${a.id}" data-arg2="${a.username || ''}">${t('household.unlink_sub')}</button>`,
      )}</div>`,
    );
  }
  if (!parts.length) {
    parts.push(html`<div class="text-mut">${t('household.state_none', { cur: d.currency || '' })}</div>`);
  }
  if (d.former_links?.length) {
    parts.push(html`<div class="info-note" role="note">
      ${tText('household.former_intro')}${list(
        d.former_links,
        a => html`<span class="text-mut">${a.via ? t('household.former_via', { via: a.via }) : ''}</span>
              <button class="btn btn-secondary btn-sm" data-click="dismissFormerLink" data-arg="${a.id}">${t('household.former_dismiss')}</button>`,
      )}
    </div>`);
  }
  setHtml(stateEl, joinHtml(parts));

  // Every account may invite and redeem: each of several parent accounts needs its own invitation.
  if (inviteEl) inviteEl.hidden = false;
  if (redeemEl) redeemEl.hidden = false;
}

async function createHouseholdInvite() {
  const d = await api('POST', '/v2/settings/household/invite', {});
  if (!d.success) {
    showError(d);
    return;
  }
  const out = byId('household-invite-out');
  byId('household-invite-code').value = d.code ?? '';
  if (out) out.hidden = false;
  toast(tText('household.invite_created'), 'success');
}

async function copyHouseholdInvite() {
  const el = byId('household-invite-code');
  if (!el?.value) return;
  // The clipboard can fail (no HTTPS, permission denied): then select instead of failing silently.
  try {
    await navigator.clipboard.writeText(el.value);
    toast(tText('household.invite_copied'), 'success');
  } catch (_) {
    el.select();
    toast(tText('household.invite_copy_manual'), 'info');
  }
}

/** Refusals that concern the typed code stand at its field. */
const INVITE_FIELDS = {
  invite_code_invalid: 'household-redeem-code',
  invite_code_expired: 'household-redeem-code',
  account_with_itself: 'household-redeem-code',
  account_already_linked: 'household-redeem-code',
  link_creates_cycle: 'household-redeem-code',
};

async function redeemHouseholdInvite() {
  const code = (byId('household-redeem-code')?.value || '').trim();
  if (!code) {
    fieldError('household-redeem-code', tText('household.redeem_empty'));
    return;
  }
  // Resolve the code first: whoever agrees should know whom they are giving access.
  const p = await api('POST', '/v2/settings/household/redeem/check', { code });
  if (!p.success) {
    responseError(p, INVITE_FIELDS, tText('settings.error'));
    return;
  }
  const name = p.inviter.username;
  // The question names the collection the main account will see; it stands in the proof dialog so the
  // user is not asked twice. The factor's code travels as `factor_code` (`code` is the invitation).
  const d = await withStepUp(
    proof => api('POST', '/v2/settings/household/redeem', { code, ...proof }),
    'password',
    'factor_code',
    {
      title: tText('household.redeem_question', { name }),
      text: tText('household.redeem_confirm_text', { name }),
      confirm: tText('household.redeem_submit'),
    },
  );
  if (!d) return;
  if (!d.success) {
    responseError(d, INVITE_FIELDS, tText('settings.error'));
    return;
  }
  byId('household-redeem-code').value = '';
  // tText + raw name: the toast sets text, so esc() would show "Brickfan &amp; Co".
  const linked = /** @type {{ linked_to?: { username?: string } }} */ (d).linked_to;
  toast(tText('household.redeem_ok', { name: linked?.username || '' }), 'success');
  loadHousehold();
}

/**
 * @param {string} mainUserId
 * @param {string} name
 */
async function unlinkFromParent(mainUserId, name) {
  if (
    !(await confirmDelete(
      tText('household.unlink_confirm_title', { name }),
      tText('household.unlink_confirm_text_parent', { name }),
      'link',
      { button: 'confirm.btn.link_unlink', kind: 'btn-primary' },
    ))
  )
    return;
  const d = await api('POST', '/v2/settings/household/unlink', { main_user_id: parseInt(mainUserId, 10) });
  if (!d.success) {
    showError(d);
    return;
  }
  toast(tText('household.unlink_ok'), 'success');
  loadHousehold();
}

/**
 * @param {string} subUserId
 */
async function dismissFormerLink(subUserId) {
  const d = await api('POST', '/v2/settings/household/former/dismiss', { sub_user_id: parseInt(subUserId, 10) });
  if (!d.success) {
    showError(d);
    return;
  }
  loadHousehold();
}

/**
 * @param {string} subUserId
 * @param {string} name
 */
async function unlinkHousehold(subUserId, name) {
  if (
    !(await confirmDelete(
      tText('household.unlink_confirm_title', { name }),
      tText('household.unlink_confirm_text', { name }),
      'link',
      { button: 'confirm.btn.link_unlink', kind: 'btn-primary' },
    ))
  )
    return;
  const d = await api(
    'POST',
    '/v2/settings/household/unlink',
    subUserId ? { sub_user_id: parseInt(subUserId, 10) } : {},
  );
  if (!d.success) {
    showError(d);
    return;
  }
  toast(tText('household.unlink_ok'), 'success');
  loadHousehold();
}

registerActions({
  copyHouseholdInvite,
  createHouseholdInvite,
  redeemHouseholdInvite,
  unlinkHousehold,
  unlinkFromParent,
  dismissFormerLink,
});

registerView('household', { open: loadHousehold });

subscribe('householdChanged', () => loadHousehold());
