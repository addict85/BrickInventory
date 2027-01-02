import { genuine, registerActions } from '../../core/registry.js';
import { t, tText } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { byId, setHtml } from '../../generic/dom.js';
import { toast, showError } from '../../generic/messages.js';
import { fieldError, responseError } from '../../generic/form.js';
import { html, joinHtml } from '../../core/escaping.js';
import { confirmDelete, withStepUp } from '../../generic/confirm-prompt.js';
import { fmtDate } from '../../generic/format.js';
import { registerView } from '../../core/view-hooks.js';
import { frameEmpty, frameFailed, frameLoading } from '../../components/view-frame.js';
// Menu → Freigaben: read-only access for people without an account (src/shares, docs/sharing.md). The
// server mails link and code; this page never sees either.

/** Refusals that concern one field stand at it. */
const FIELDS = {
  share_email_invalid: 'share-email',
  share_name_required: 'share-invitee',
  share_name_invalid: 'share-invitee',
  share_owner_name_invalid: 'share-owner',
  share_views_required: 'share-email',
};

async function loadShares() {
  const list = byId('shares-list');
  if (list && !list.childElementCount) frameLoading(list, { kind: 'rows', count: 2 });
  const d = await api('GET', '/v2/shares');
  if (frameFailed(list, d, { again: 'loadShares', keep: !list?.querySelector('.skeleton-list') })) return;
  // Without mail the code cannot reach the guest: a long form nobody can send gives way to the explanation.
  byId('shares-mail-missing').hidden = d.mail_ready;
  byId('shares-form').disabled = !d.mail_ready;
  byId('shares-form').hidden = !d.mail_ready;
  for (const o of document.querySelectorAll('#share-days option'))
    o.textContent = tText('shares.days', { n: o.getAttribute('value') });
  renderShares(d.shares ?? []);
}

/** @param {import('../../../../frontend-types/contract').SharesResponse['shares']} shares */
function renderShares(shares) {
  const list = byId('shares-list');
  if (!shares.length) {
    frameEmpty(list, { ico: 'mail', titleKey: 'shares.none', compact: true });
    return;
  }
  setHtml(
    list,
    html`<ul class="share-list">${shares.map(s => {
      const active = s.status === 'active';
      const views = s.views.map(v => tText(`share.view.${v}`)).join(', ');
      const opened = s.last_opened_at
        ? t('shares.last_opened', { date: fmtDate(s.last_opened_at, 'datetime') })
        : t('shares.never_opened');
      return html`<li>
        <div class="share-text"><div><strong>${s.invitee_name}</strong> · ${s.email}</div>
          <div class="text-mut">${views}${s.views.includes('finances') && s.show_purchase_prices ? html` · ${t('shares.with_prices')}` : html``}</div>
          <div class="text-mut">${t(`shares.status.${s.status}`)} · ${t('shares.created', { date: fmtDate(s.created_at) })} · ${t('shares.expires', { date: fmtDate(s.expires_at) })} · ${opened} · ${t('shares.devices', { n: s.devices })}${s.unbound_devices ? html` · ${t('shares.unbound_devices', { n: s.unbound_devices })}` : html``}</div></div>
        <span class="household-action">${
          s.status === 'revoked'
            ? html``
            : joinHtml([
                html`<button class="btn btn-secondary btn-sm" data-click="extendShare" data-arg="${s.id}">${t('shares.extend')}</button>`,
                active
                  ? html`<button class="btn btn-secondary btn-sm" data-click="resendShare" data-arg="${s.id}" data-arg2="${s.email}">${t('shares.resend')}</button>`
                  : html``,
                html`<button class="btn btn-secondary btn-sm" data-click="revokeShare"${genuine()} data-arg="${s.id}" data-arg2="${s.invitee_name}">${t('shares.revoke')}</button>`,
              ])
        }</span>
      </li>`;
    })}</ul>`,
  );
}

/** @typedef {import('../../../../frontend-types/contract').ShareView} ShareView */
const SHARE_VIEWS = ['sets', 'parts', 'minifigs', 'wanted', 'finances'];
/** @param {string} v @returns {v is ShareView} */
const isShareView = v => SHARE_VIEWS.includes(v);

async function createShare() {
  const email = byId('share-email').value.trim();
  const invitee = byId('share-invitee').value.trim();
  const views = [...document.querySelectorAll('input[name="share-view"]:checked')]
    .map(el => (el instanceof HTMLInputElement ? el.value : ''))
    .filter(isShareView);
  if (!email) return fieldError('share-email', tText('shares.email_missing'));
  if (!invitee) return fieldError('share-invitee', tText('shares.name_missing'));
  if (!views.length) return toast(tText('shares.views_missing'), 'error');
  const owner = byId('share-owner').value.trim();
  // A share is lasting access: the server asks for a fresh proof, the dialog answers it.
  const d = await withStepUp(
    proof =>
      api('POST', '/v2/shares', {
        email,
        invitee_name: invitee,
        ...(owner ? { owner_name: owner } : {}),
        views,
        // Without the finances view the prices show nowhere; false keeps them off if it is added later.
        show_purchase_prices: views.includes('finances') && byId('share-prices').checked,
        valid_days: Number(byId('share-days').value) || 90,
        ...proof,
      }),
    'password',
    'code',
    { title: tText('shares.invite_confirm') },
  );
  if (!d) return;
  if (!d.success) {
    responseError(d, FIELDS, tText('settings.error'));
    return;
  }
  byId('share-email').value = '';
  byId('share-invitee').value = '';
  toast(tText('shares.invited', { email }), 'success');
  loadShares();
}

/** @param {string} id */
async function extendShare(id) {
  const d = await withStepUp(
    proof => api('POST', `/v2/shares/${Number(id)}/extend`, { valid_days: 90, ...proof }),
    'password',
    'code',
    { title: tText('shares.extend') },
  );
  if (!d) return;
  if (!d.success) {
    showError(d);
    return;
  }
  toast(tText('shares.extended', { date: fmtDate(d.share.expires_at) }), 'success');
  loadShares();
}

/** @param {string} id @param {string} email */
async function resendShare(id, email) {
  const d = await api('POST', `/v2/shares/${Number(id)}/resend`, {});
  if (!d.success) {
    showError(d);
    return;
  }
  toast(tText('shares.resent', { email }), 'success');
  loadShares();
}

/** @param {string} id @param {string} name */
async function revokeShare(id, name) {
  if (
    !(await confirmDelete(tText('shares.revoke_title', { name }), tText('shares.revoke_text'), 'link', {
      button: 'shares.revoke',
      kind: 'btn-danger',
    }))
  )
    return;
  const d = await api('POST', `/v2/shares/${Number(id)}/revoke`, {});
  if (!d.success) {
    showError(d);
    return;
  }
  toast(tText('shares.revoked'), 'success');
  loadShares();
}

/** "Kaufpreise zeigen" only acts under "Finanzen": greyed out while that is not chosen. */
function sharePricesState() {
  const finances = document.querySelector('input[name="share-view"][value="finances"]');
  byId('share-prices').disabled = !(finances instanceof HTMLInputElement && finances.checked);
}

registerActions({ loadShares, createShare, extendShare, resendShare, revokeShare, sharePricesState });

registerView('shares', { open: loadShares });
