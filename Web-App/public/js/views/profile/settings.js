// The own account's settings: profile, password, theme, currency and valuation condition, and
// deleting the stock or the account. What only administrators set is in server-admin.js;
// household, user management, alerts and storage locations have their own files.
import { emit } from '../../core/events.js';
import { registerActions } from '../../core/registry.js';
import { I18N, LANG, applyLang, tRaw } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { G, setHtml } from '../../generic/dom.js';
import { responseError, fieldError, passwordRuleText } from '../../generic/form.js';
import { _updateLangSelect, applyTheme, initDefaultCondition, showUsernames } from '../../components/account.js';
import { reportAtField, toast, showError } from '../../generic/messages.js';
import {
  accountCurrency,
  loggedInAccount,
  settingsSnapshot,
  setAccountCurrency,
  setSettingsSnapshot,
} from '../../core/state.js';
import { html } from '../../core/escaping.js';
import { confirmDelete, withStepUp } from '../../generic/confirm-prompt.js';
import { DEFAULT_CURRENCY } from '../../generic/currencies.js';
import { registerView } from '../../core/view-hooks.js';
export async function loadProfile() {
  const dw = G('dark-choice');
  if (dw && window.__bimDarkValue) dw.value = window.__bimDarkValue();
  loadOwnTheme();
  const d = await api('GET', '/v2/auth/profile');
  const u = d.success ? d.user : null;
  if (!u) return;
  G('prof-first').value = u.first_name || '';
  G('prof-last').value = u.last_name || '';
  G('prof-user').value = u.username || '';
  G('prof-email').value = u.email || '';
  G('prof-email').dataset.soFar = u.email || '';
  showEmailState(u);
}

/** @param {{ email?: string | null, email_verified?: boolean, new_email?: string | null }} u */
function showEmailState(u) {
  // Without an address there is nothing to confirm — "verified" next to an empty field would contradict itself.
  const vEl = G('prof-email-verified');
  if (vEl)
    setHtml(
      vEl,
      !u.email
        ? ''
        : u.email_verified
          ? html`<span class="email-ok">${tRaw('profile.verified')}</span>`
          : html`<span class="email-open">${tRaw('profile.not_verified')}</span>`,
    );
  // The new address only takes effect after the confirmation link; until then it only shows here.
  const hint = G('prof-email-hint');
  if (hint) hint.textContent = u.new_email ? tRaw('profile.email_pending', { email: u.new_email }) : '';
}

/** Account theme choice: own theme or the admin's default. */
async function loadOwnTheme() {
  const sel = G('design-choice');
  if (!sel) return;
  const d = await api('GET', '/v2/settings/theme');
  if (!d.success) return;
  showThemeChoice(d);
}

/** @param {import('../../../../frontend-types/contract').AppThemeResponse} d */
function showThemeChoice(d) {
  const sel = /** @type {HTMLSelectElement} */ (/** @type {unknown} */ (G('design-choice')));
  const NAMES = {
    classic: 'settings.theme_classic',
    brick: 'settings.theme_brick',
    werkbank: 'settings.theme_werkbank',
    farbfaecher: 'settings.theme_farbfaecher',
    noppe: 'settings.theme_noppe',
    hochglanz: 'settings.theme_hochglanz',
  };
  const defaultName = tRaw(/** @type {Record<string, string>} */ (NAMES)[d.preset ?? ''] || NAMES.classic);
  sel.options[0].textContent = tRaw('settings.own_theme_default', { name: defaultName });
  sel.value = d.own || '';
  // A sentence about the chosen theme: theme names alone don't say what it looks like.
  // Werkbank has no light variant; that is noted here too.
  const hint = G('design-hint');
  const active = d.own || d.preset || 'classic';
  const DESCRIPTIONS = {
    classic: 'settings.theme_desc.classic',
    brick: 'settings.theme_desc.brick',
    werkbank: 'settings.theme_desc.werkbank',
    farbfaecher: 'settings.theme_desc.farbfaecher',
    noppe: 'settings.theme_desc.noppe',
    hochglanz: 'settings.theme_desc.hochglanz',
  };
  const description = /** @type {Record<string, string>} */ (DESCRIPTIONS)[active];
  if (hint) hint.textContent = description ? tRaw(description) : '';
  // For a theme with no light variant, the choice below has no effect; the note shows right where it is made.
  const darkOnly = !!window.__bimOnlyDark?.(active),
    dw = G('dark-choice'),
    dh = G('dark-hint');
  if (dw) dw.disabled = darkOnly;
  if (dh) dh.hidden = !darkOnly;
}

async function setOwnDesign() {
  const theme = G('design-choice').value;
  const d = await api('POST', '/v2/settings/user/theme', { theme });
  if (!d.success) {
    showError(d);
    return;
  }
  applyTheme(d.theme);
  if (settingsSnapshot) settingsSnapshot.app_theme = d.theme;
  showThemeChoice(d);
  reportAtField(G('design-choice'));
}

// Display settings take effect right away: currency and default condition save on selection.
async function saveCurrency() {
  const value = G('s-cur').value;
  // Market prices exist per currency; after a switch they're missing until the price job fetches them. Without
  // this confirmation it looked as if all values had been lost.
  if (
    value !== accountCurrency &&
    !(await confirmDelete(
      tRaw('account.currency_change_title'),
      tRaw('account.currency_change_text', { alt: accountCurrency, new: value }),
      'finances',
      { button: 'account.currency_change_button', kind: 'bp' },
    ))
  ) {
    G('s-cur').value = accountCurrency;
    return;
  }
  const d = await api('POST', '/v2/settings', { currency: value });
  if (!d.success) {
    showError(d);
    return;
  }
  setAccountCurrency(value);
  if (settingsSnapshot) settingsSnapshot.currency = value;
  emit('householdChanged');
  emit('metricsLoad');
  if (document.getElementById('tab-gallery')?.classList.contains('active')) emit('collectionLoad');
  reportAtField(G('s-cur'));
  toast(tRaw('account.currency_saved_market', { w: value }), 'success');
}

async function saveState() {
  const condVal = G('s-default-condition')?.value || 'N';
  const d = await api('POST', '/v2/settings/user/default-condition', { condition: condVal });
  if (!d?.success) {
    showError(d);
    return;
  }
  initDefaultCondition();
  reportAtField(G('s-default-condition'));
}

/** Refusals that name one field of the profile form. */
const PROFILE_FIELDS = {
  username_invalid: 'prof-user',
  username_taken: 'prof-user',
  email_invalid: 'prof-email',
  name_invalid: 'prof-first',
};
G('btn-sav-prof').onclick = async () => {
  const first_name = G('prof-first').value.trim();
  const last_name = G('prof-last').value.trim();
  const username = G('prof-user').value.trim();
  const email = G('prof-email').value.trim();
  if (!username) {
    fieldError('prof-user', tRaw('profile.username_empty'));
    return;
  }
  const btn = G('btn-sav-prof');
  btn.disabled = true;
  try {
    const d = await withStepUp(
      proof => api('PUT', '/v2/auth/profile', { username, email, first_name, last_name, ...proof }),
      'password_current',
    );
    if (!d) return;
    if (!d.success) {
      responseError(d, PROFILE_FIELDS, tRaw('profile.save_error'));
      return;
    }
    await loadProfile();
    // The name shown in the header is otherwise only set at startup.
    if (loggedInAccount) {
      loggedInAccount.username = username;
      showUsernames();
    }
    if (d.emailChanged && !d.emailSent) toast(tRaw('profile.mail_not_sent'), 'error');
    else if (d.emailChanged) toast(tRaw('profile.saved_mail'), 'success');
    else reportAtField(btn);
  } finally {
    btn.disabled = false;
  }
};

G('btn-sav-pw').onclick = async () => {
  const pwN = G('pw-n').value,
    pwR = G('pw-r').value;
  // All field errors at once: shown one at a time, fixing the length only then revealed the mismatch.
  const errorN = pwN ? (passwordRuleText(pwN) ?? '') : tRaw('settings.password.fill_all');
  const errorR = pwN && pwN !== pwR ? tRaw('settings.password.mismatch') : '';
  fieldError('pw-n', errorN);
  fieldError('pw-r', errorR);
  if (errorN || errorR) {
    G(errorN ? 'pw-n' : 'pw-r').focus();
    return;
  }
  const btn = G('btn-sav-pw');
  btn.disabled = true;
  try {
    const dPw = await withStepUp(
      proof =>
        api('POST', '/v2/auth/change-password', {
          newPassword: pwN,
          passkeys_revoked: !!G('pw-pk')?.checked,
          ...proof,
        }),
      'current',
    );
    if (!dPw) return;
    if (!dPw.success) {
      responseError(
        dPw,
        {
          all_fields_required: 'pw-n',
          password_too_short: 'pw-n',
          password_too_long: 'pw-n',
          password_too_common: 'pw-n',
        },
        tRaw('settings.error'),
      );
      return;
    }
    G('pw-n').value = G('pw-r').value = '';
    // A revealed field would show the next password typed here in plain text.
    for (const id of ['pw-n', 'pw-r']) if (G(id).type !== 'password') toggleSecret(id);
    if (G('pw-pk')) G('pw-pk').checked = true;
    toast(tRaw('account.password_changed'), 'success');
  } finally {
    btn.disabled = false;
  }
};

/** @param {Record<string, string>} s */
function applySettings(s) {
  // Only apply when the profile's fields are actually in the DOM
  if (!G('s-cur')) return;
  setAccountCurrency(s.currency || DEFAULT_CURRENCY);
  // Apply language preference from server only if explicitly set
  if (s.language && I18N[s.language] && s.language !== LANG) applyLang(s.language, false);
  _updateLangSelect();
  const _set = (/** @type {string} */ id, /** @type {string} */ v) => {
    const el = G(id);
    if (el) el.value = v;
  };
  _set('s-cur', accountCurrency);
  _set('s-default-condition', s.user_default_condition || s.default_price_condition || 'N');
  emit('settingsApplied', s);
}
export async function loadSettings() {
  // Show cached data right away, so the tab never appears empty
  if (settingsSnapshot) applySettings(settingsSnapshot);
  emit('householdChanged');
  const d = await api('GET', '/v2/settings/raw');
  if (!d.success) return;
  setSettingsSnapshot(d.settings);
  applySettings(d.settings);
}

G('btn-dall').onclick = async () => {
  // Everything into the trash at once: a stolen session must not suffice, so the server wants a
  // fresh proof and its dialog is the only question. Only the OWN account (server-side).
  const d = await withStepUp(proof => api('DELETE', '/v2/inventory', proof), 'password', 'code', {
    title: tRaw('settings.delete_all.title'),
    text: tRaw('settings.delete_all.text'),
    confirm: tRaw('confirm.btn.all_delete'),
  });
  if (!d) return;
  if (!d.success) {
    showError(d);
    return;
  }
  toast(tRaw('settings.delete_all.done', { n: d.sets + d.parts + d.minifigs }), 'success');
  // Sets, parts and figures are all gone: every list reloads.
  emit('stockChanged');
  emit('metricsLoad');
};
G('btn-account-delete').onclick = async () => {
  // Final and without a trash, hence the question; the server then wants the step-up proof.
  const yes = await confirmDelete(
    tRaw('settings.delete_account.title'),
    tRaw('settings.delete_account.text'),
    'delete',
    { button: 'confirm.btn.account_delete', kind: 'bd' },
  );
  if (!yes) return;
  const d = await withStepUp(proof => api('DELETE', '/v2/auth/account', proof));
  if (!d) return;
  if (!d?.success) {
    showError(d);
    return;
  }
  location.href = '/';
};

// Importing wanted lists lives with sets, parts and minifigs (js/views/wanted/wanted-xml.js), not here any more:
// you import where you see the entries afterwards.

/**
 * Show or re-hide a masked field (the eye button).
 * @param {string} id
 */
function toggleSecret(id) {
  const field = G(id);
  const btn = document.querySelector(`[data-click="toggleSecret"][data-arg="${id}"]`);
  if (!field || !btn) return;
  const reveal = field.type === 'password';
  field.type = reveal ? 'text' : 'password';
  btn.setAttribute('aria-pressed', String(reveal));
  btn.querySelector('use')?.setAttribute('href', reveal ? '#i-eye-close' : '#i-eye');
}

registerActions({
  saveCurrency,
  saveState,
  setOwnDesign,
  toggleSecret,
});
registerView('settings', {
  open: loadSettings,
  reload: () => {
    loadSettings();
    loadProfile();
  },
});

// A language change redraws only the texts: loadProfile() would overwrite name fields being edited.
registerView('profile', {
  open: () => {
    loadSettings();
    loadProfile();
  },
  reload: async () => {
    loadOwnTheme();
    const d = await api('GET', '/v2/auth/profile');
    if (d.success && d.user) showEmailState(d.user);
  },
});
