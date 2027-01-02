import { registerActions } from '../../core/registry.js';
import { tText } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { withStepUp, withAdminStepUp } from '../../generic/confirm-prompt.js';
import { ico, byId, buttonBusy, queryAll, queryOne, setHtml, insertHtml } from '../../generic/dom.js';
import { passwordRuleText, formError } from '../../generic/form.js';
import { hideRbHint, showRbHint } from '../../components/account.js';
import { toast, discardToasts, showError } from '../../generic/messages.js';
import { openCapture, clearerReason } from '../../components/components.js';
import { html } from '../../core/escaping.js';
import { DEFAULT_CURRENCY } from '../../generic/currencies.js';
import { accountCurrency } from '../../core/state.js';
import { setAccountCurrency } from '../../core/state-store.js';
import { viewState } from '../../core/view-state.js';
import { registerTarget } from '../../core/targets.js';

const setupState = viewState(() => ({
  // Setup wizard: admins only, while something is missing; "Later" closes it until the next login.
  /** The steps of this pass; "password" only while the start password still applies. */
  /** @type {string[]} */
  steps: [],
  now: 0,
  /** Which sources already have a saved credential; then an empty field re-checks that one. */
  /** @type {Record<string, boolean>} */
  saved: {},
  /** What was filled in when a source was last checked: "next" does not ask about the same values twice. */
  /** @type {Record<string, string>} */
  checked: {},
  /** The currency both the own account and new accounts already have: "next" saves only a change. */
  savedCurrency: '',
}));

/** @type {Record<string, Record<string, string>>} */
const SOURCE_FIELDS = {
  rebrickable: { rebrickable_api_key: 'wiz-rb' },
  brickset: { brickset_api_key: 'wiz-bs' },
  bricklink: {
    bricklink_consumer_key: 'wiz-bl-ck',
    bricklink_consumer_secret: 'wiz-bl-cs',
    bricklink_token: 'wiz-bl-tv',
    bricklink_token_secret: 'wiz-bl-ts',
  },
};

function render() {
  const modal = byId('setup-modal');
  for (const el of queryAll('.wiz-step', modal))
    el.classList.toggle('active', el.dataset.step === setupState.steps[setupState.now]);
  const title = queryOne('.wiz-step.active .wiz-title', modal)?.firstChild?.textContent?.trim();
  const step = tText('setup.step', { n: setupState.now + 1, of: setupState.steps.length });
  // A status line: the focus stays on "next", so this is all a screen reader hears of the new step.
  byId('wiz-steps').textContent = title ? `${step}: ${title}` : step;
  byId('wiz-later').hidden = setupState.now === setupState.steps.length - 1;
  byId('wiz-back').hidden = setupState.now === 0;
  byId('wiz-next').textContent =
    setupState.now === setupState.steps.length - 1 ? tText('setup.finish') : tText('setup.next');
  // Toasts belong to the step they arose in; they're shown at the field anyway.
  discardToasts();
}

/**
 * @param {string} source
 * @param {boolean | null} ok  null: not checked yet
 */
function setStatus(source, ok) {
  const el = byId(`wiz-status-${source}`);
  if (!el) return;
  el.className = ok === null ? '' : ok ? 'wiz-status ok' : 'wiz-status missing';
  setHtml(
    el,
    ok === null
      ? ''
      : html`${ico(ok ? 'ok' : 'error')}<span class="vh">${tText(ok ? 'setup.test_ok' : 'setup.test_failed')}</span>`,
  );
}

/** Message on the section; the raw reason sits expandable below it. */
/** @param {string} source @param {string} text @param {string} [details] @param {string[]} [fields] */
function sourceError(source, text, details = '', fields = []) {
  const box = byId(`wiz-error-${source}`);
  if (!box) return;
  formError(box, text, fields);
  if (text && details && details !== text)
    insertHtml(
      box,
      'beforeend',
      html`<details class="error-details"><summary>${tText('list.details')}</summary><code>${details}</code></details>`,
    );
}

/** The own currency if new accounts get the same one, else ''. */
async function sharedCurrency() {
  const raw = await api('GET', '/v2/settings/raw');
  if (!raw.success) return '';
  return (raw.settings?.default_currency || DEFAULT_CURRENCY) === accountCurrency ? accountCurrency : '';
}

/** Opens by itself only while the start password applies or the collection is empty; otherwise the hint
 * banner is enough. */
async function checkSetup() {
  const d = await api('GET', '/v2/settings/setup');
  if (!d?.success || !d.open) return;
  if (!d.change_password) {
    const s = (await api('GET', '/v2/stats'))?.stats;
    const total = s ? (s.total_sets || 0) + (s.total_parts || 0) + (s.total_minifigs || 0) : 0;
    if (total > 0) return;
  }
  setupState.steps = [
    ...(d.change_password ? ['password'] : []),
    'currency',
    'rebrickable',
    'bricklink',
    'brickset',
    'first-set',
  ];
  byId('wiz-currency').value = accountCurrency;
  setupState.savedCurrency = await sharedCurrency();
  setupState.now = 0;
  setupState.checked = {};
  setupState.saved = Object.fromEntries(Object.entries(d.sources || {}).map(([q, ok]) => [q, !!ok]));
  for (const [q, ok] of Object.entries(setupState.saved)) setStatus(q, ok ? true : null);
  render();
  byId('setup-modal').classList.add('open');
  hideRbHint();
}

function close() {
  byId('setup-modal').classList.remove('open');
}

async function finish() {
  close();
  const d = await api('POST', '/v2/settings/setup/complete');
  if (!d?.success) showError(d);
}

function setupLater() {
  close();
  // Saved in the wizard, the checkmark is already there; the cache doesn't know yet.
  if (!byId('wiz-status-rebrickable')?.classList.contains('ok')) showRbHint();
}

function setupBack() {
  if (setupState.now > 0) {
    setupState.now--;
    render();
  }
}

/** What is typed into a source's fields, as one comparable text. @param {string} source */
const filledIn = source =>
  Object.values(SOURCE_FIELDS[source] ?? {})
    .map(id => byId(id).value.trim())
    .join('\n');

/** The main button leaves nothing typed behind: a filled-in source is saved and checked first. A refused
 * check stops once; the same values again go on, or a server without internet would hold the wizard.
 * @param {string} source @returns {Promise<boolean>} whether the step is done */
async function sourceStepDone(source) {
  const typed = filledIn(source);
  if (!typed.trim() || setupState.checked[source] === typed) return true;
  if (await setupSource(source)) return true;
  if (setupState.checked[source] === typed)
    byId(`wiz-error-${source}`)?.append(
      Object.assign(document.createElement('p'), { textContent: tText('setup.next_unchecked') }),
    );
  return false;
}

/** @returns {Promise<boolean>} whether the wizard may leave the current step */
async function stepDone() {
  const step = setupState.steps[setupState.now] ?? '';
  if (step === 'currency') return saveCurrencyStep();
  if (SOURCE_FIELDS[step]) return sourceStepDone(step);
  return true;
}

async function setupNext() {
  // A typed password is set, not skipped; setupPassword() comes back here with empty fields.
  if (setupState.steps[setupState.now] === 'password' && (byId('wiz-pw-new').value || byId('wiz-pw-repeat').value)) {
    await setupPassword();
    return;
  }
  const release = buttonBusy(byId('wiz-next'));
  try {
    if (!(await stepDone())) return;
  } finally {
    release();
  }
  if (setupState.now < setupState.steps.length - 1) {
    setupState.now++;
    render();
    return;
  }
  await finish();
}

async function setupPassword() {
  const newValue = byId('wiz-pw-new').value,
    again = byId('wiz-pw-repeat').value;
  const box = byId('wiz-pw-error');
  formError(box, '');
  const rule = passwordRuleText(newValue);
  if (rule) {
    formError(box, rule, ['wiz-pw-new']);
    return;
  }
  if (newValue !== again) {
    formError(box, tText('settings.password.mismatch'), ['wiz-pw-repeat']);
    return;
  }
  const d = await withStepUp(
    proof => api('POST', '/v2/auth/change-password', { newPassword: newValue, ...proof }),
    'current',
  );
  if (!d) return;
  if (!d.success) {
    formError(box, d?.error || tText('settings.error'), ['wiz-pw-new']);
    return;
  }
  ['wiz-pw-new', 'wiz-pw-repeat'].forEach(id => {
    byId(id).value = '';
  });
  toast(tText('setup.pw_done'), 'success');
  await setupNext();
}

/** The admin's own currency and the default for accounts created later, in one write: a
 * fresh installation holds no prices yet, so the switch needs no confirmation. */
async function saveCurrencyStep() {
  const value = byId('wiz-currency').value;
  if (value === setupState.savedCurrency) return true;
  const d = await withAdminStepUp(
    proof => api('POST', '/v2/settings', { currency: value, default_currency: value, ...proof }),
    { title: tText('setup.currency_confirm') },
  );
  if (!d) return false;
  if (!d.success) {
    formError(byId('wiz-currency-error'), d?.error || tText('settings.error'), ['wiz-currency']);
    return false;
  }
  setupState.savedCurrency = value;
  setAccountCurrency(value);
  return true;
}

/**
 * Save whatever is filled in (empty fields stay as they are), then test.
 * @param {string} source
 * @returns {Promise<boolean>} whether the source answered with these credentials
 */
async function setupSource(source) {
  const fields = SOURCE_FIELDS[source];
  if (!fields) return false;
  /** @type {Record<string, string>} */
  const values = {};
  /** @type {string[]} */
  const empty = [];
  for (const [key, id] of Object.entries(fields)) {
    const v = byId(id).value.trim();
    if (v) values[key] = v;
    else empty.push(id);
  }
  sourceError(source, '');
  // Empty and nothing saved: say so at the field, instead of letting the server report "not configured".
  if (empty.length && !setupState.saved[source]) {
    sourceError(source, tText(empty.length > 1 ? 'setup.fields_missing' : 'setup.key_missing'), '', empty);
    setStatus(source, null);
    return false;
  }
  if (Object.keys(values).length && !(await saveSourceValues(source, fields, values, empty))) return false;
  const typed = filledIn(source);
  const d = await api('POST', '/v2/settings/test-source', { source: source });
  setupState.checked[source] = typed;
  setStatus(source, !!d?.success);
  if (d?.success) {
    toast(tText('setup.test_ok'), 'success');
    return true;
  }
  sourceTestFailed(source, fields, d);
  return false;
}

/** @returns whether saving worked; a failure is already shown at the fields.
 * @param {string} source @param {Record<string, string>} fields @param {Record<string, string>} values
 * @param {string[]} empty */
async function saveSourceValues(source, fields, values, empty) {
  const s = await withAdminStepUp(proof => api('POST', '/v2/settings', { ...values, ...proof }));
  if (!s) return false;
  if (!s.success) {
    sourceError(source, s?.error || tText('settings.error'), '', Object.values(fields));
    return false;
  }
  if (!empty.length) setupState.saved[source] = true;
  return true;
}

/** A rejected key marks every field of the source; other failures mark none.
 * @param {string} source @param {Record<string, string>} fields
 * @param {import('../../../../frontend-types/api').ApiResponse<'POST', '/v2/settings/test-source'>} d */
function sourceTestFailed(source, fields, d) {
  const { reason, details } = d?.code
    ? { reason: d.error, details: d.details == null ? undefined : String(d.details) }
    : clearerReason(d);
  sourceError(
    source,
    reason || tText('settings.error'),
    details || '',
    d?.code === 'source_rejected' ? Object.values(fields) : [],
  );
}

/**
 * Last step: head to wherever the first set is created.
 * @param {string} target
 */
function setupTarget(target) {
  const tab = (/** @type {string} */ name) => queryOne(`.ntab[data-tab="${name}"]`)?.click();
  if (target === 'catalog') tab('catalog');
  else {
    tab('gallery');
    // The file picker must open in the same click, otherwise the browser blocks it.
    if (target === 'csv') byId('csv-file')?.click();
    else openCapture();
  }
  finish();
}

// Names below are registry-exposed (index.html/connection.js) — kept unchanged.
registerActions({
  setupLater,
  setupBack,
  setupNext,
  setupPassword,
  setupSource,
  setupTarget,
});

registerTarget({ setupWizard: checkSetup });
