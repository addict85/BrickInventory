import { genuine, registerActions } from '../../core/registry.js';
import { t, tRaw } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { G, setHtml } from '../../generic/dom.js';
import { toast, showError } from '../../generic/messages.js';
import { fieldError, responseError } from '../../generic/form.js';
import { html, joinHtml } from '../../core/escaping.js';
import { confirmDelete, withStepUp } from '../../generic/confirm-prompt.js';
import { registerView } from '../../core/view-hooks.js';
import { subscribe } from '../../core/events.js';
// Settings, section household: invite, join, unlink. An account then sees the inventories of the
// linked accounts; the rules for it live in the server (src/household).

/**
 * Inviting and joining need both sides: the main account creates, the other redeems. Depending on the role
 * only one of the boxes stands there — a button the server always rejects is worse than none.
 * @internal the settings test drives it through moduleWindow()
 */
export async function loadHousehold() {
  const d = await api('GET', '/v2/settings/household');
  if (!d?.success) return;
  renderHousehold(d);
}

/**
 * The household card: parent accounts and sub-accounts are two independent sections, because an account can be both
 * at the same time. Below, the hint about accounts that were only visible via a chain and no longer
 * are.
 * @param {import('../../../../frontend-types/contract').HouseholdStatusResponse} d
 */
function renderHousehold(d) {
  const stateEl = G('household-state');
  const inviteEl = G('household-invite-box');
  const redeemEl = G('household-redeem-box');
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
      html`<div>${tRaw('household.state_parents', { n: parent.length })}${list(
        parent,
        a =>
          html`<button class="btn bs btn-sm" data-click="unlinkFromParent"${genuine()} data-arg="${a.id}" data-arg2="${a.username || ''}">${t('household.unlink_self')}</button>`,
      )}</div>`,
    );
  }
  if (d.sub_accounts?.length) {
    parts.push(
      html`${parent.length ? html`<div class="space-top-06">` : html`<div>`}${tRaw('household.state_main', { n: d.sub_accounts.length })}${list(
        d.sub_accounts,
        a =>
          html`<button class="btn bs btn-sm" data-click="unlinkHousehold"${genuine()} data-arg="${a.id}" data-arg2="${a.username || ''}">${t('household.unlink_sub')}</button>`,
      )}</div>`,
    );
  }
  if (!parts.length) {
    parts.push(html`<div class="text-mut">${t('household.state_none', { cur: d.currency || '' })}</div>`);
  }
  if (d.former_links?.length) {
    parts.push(html`<div class="info-note" role="note">
      ${tRaw('household.former_intro')}${list(
        d.former_links,
        a => html`<span class="text-mut">${a.via ? t('household.former_via', { via: a.via }) : ''}</span>
              <button class="btn bs btn-sm" data-click="dismissFormerLink" data-arg="${a.id}">${t('household.former_dismiss')}</button>`,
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
  const out = G('household-invite-out');
  G('household-invite-code').value = d.code ?? '';
  if (out) out.hidden = false;
  toast(tRaw('household.invite_created'), 'success');
}

async function copyHouseholdInvite() {
  const el = G('household-invite-code');
  if (!el?.value) return;
  // The clipboard can fail (no HTTPS, permission denied): then select instead of failing silently.
  try {
    await navigator.clipboard.writeText(el.value);
    toast(tRaw('household.invite_copied'), 'success');
  } catch (_) {
    el.select();
    toast(tRaw('household.invite_copy_manual'), 'info');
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
  const code = (G('household-redeem-code')?.value || '').trim();
  if (!code) {
    fieldError('household-redeem-code', tRaw('household.redeem_empty'));
    return;
  }
  // Resolve the code first: whoever agrees should know whom they are giving access.
  const p = await api('POST', '/v2/settings/household/redeem/check', { code });
  if (!p.success) {
    responseError(p, INVITE_FIELDS, tRaw('settings.error'));
    return;
  }
  const name = p.inviter.username;
  // The main account then sees and changes the own collection — hence the question naming it. It
  // stands in the proof's dialog: a yes/no first and the password right after asked twice. The
  // route always demands the proof, so the first call without one links nothing.
  // The invitation code already takes `code`: the factor's code travels as `factor_code`.
  const d = await withStepUp(
    proof => api('POST', '/v2/settings/household/redeem', { code, ...proof }),
    'password',
    'factor_code',
    {
      title: tRaw('household.redeem_question', { name }),
      text: tRaw('household.redeem_confirm_text', { name }),
      confirm: tRaw('household.redeem_submit'),
    },
  );
  if (!d) return;
  if (!d.success) {
    responseError(d, INVITE_FIELDS, tRaw('settings.error'));
    return;
  }
  G('household-redeem-code').value = '';
  // tRaw + raw name: the toast sets text, so esc() would show "Brickfan &amp; Co".
  const linked = /** @type {{ linked_to?: { username?: string } }} */ (d).linked_to;
  toast(tRaw('household.redeem_ok', { name: linked?.username || '' }), 'success');
  loadHousehold();
}

/**
 * @param {string} mainUserId
 * @param {string} name
 */
async function unlinkFromParent(mainUserId, name) {
  if (
    !(await confirmDelete(
      tRaw('household.unlink_confirm_title', { name }),
      tRaw('household.unlink_confirm_text_parent', { name }),
      'link',
      { button: 'confirm.btn.link_unlink', kind: 'bp' },
    ))
  )
    return;
  const d = await api('POST', '/v2/settings/household/unlink', { main_user_id: parseInt(mainUserId, 10) });
  if (!d.success) {
    showError(d);
    return;
  }
  toast(tRaw('household.unlink_ok'), 'success');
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
      tRaw('household.unlink_confirm_title', { name }),
      tRaw('household.unlink_confirm_text', { name }),
      'link',
      { button: 'confirm.btn.link_unlink', kind: 'bp' },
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
  toast(tRaw('household.unlink_ok'), 'success');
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
