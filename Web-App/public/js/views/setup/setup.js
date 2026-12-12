import { registerActions } from '../../core/registry.js';
import { tRaw } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { withStepUp } from '../../generic/confirm-prompt.js';
import { ico, G, queryAll, queryOne, setHtml, insertHtml } from '../../generic/dom.js';
import { passwordRuleText, formError } from '../../generic/form.js';
import { hideRbHint, showRbHint } from '../../components/account.js';
import { toast, discardToasts, showError } from '../../generic/messages.js';
import { openCapture, clearerReason } from '../../components/components.js';
import { html } from '../../core/escaping.js';
import { accountCurrency, setAccountCurrency } from '../../core/state.js';
import { viewState } from '../../core/view-state.js';
import { registerTarget } from '../../core/targets.js';

const setupState = viewState(() => ({
  // ═══ First-run setup wizard (server: routes/api/settings.ts /settings/einrichtung) ═
  // Admins only, and only while something is still missing. "Later" just closes it — the wizard comes back
  // on the next login, until it is completed.
  /** The steps of this pass; "password" only while the start password still applies. */
  /** @type {string[]} */
  steps: [],
  now: 0,
  /** Which sources already have a saved credential; then an empty field re-checks that one. */
  /** @type {Record<string, boolean>} */
  saved: {},
  currencySaved: false,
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
  const modal = G('setup-modal');
  for (const el of queryAll('.wiz-step', modal))
    el.classList.toggle('active', el.dataset.step === setupState.steps[setupState.now]);
  G('wiz-steps').textContent = tRaw('setup.step', { n: setupState.now + 1, of: setupState.steps.length });
  G('wiz-later').hidden = setupState.now === setupState.steps.length - 1;
  G('wiz-back').hidden = setupState.now === 0;
  G('wiz-next').textContent =
    setupState.now === setupState.steps.length - 1 ? tRaw('setup.finish') : tRaw('setup.next');
  // Toasts belong to the step they arose in; they're shown at the field anyway.
  discardToasts();
}

/**
 * @param {string} source
 * @param {boolean | null} ok  null: not checked yet
 */
function setStatus(source, ok) {
  const el = G(`wiz-status-${source}`);
  if (!el) return;
  el.className = ok === null ? '' : ok ? 'wiz-status ok' : 'wiz-status missing';
  setHtml(
    el,
    ok === null
      ? ''
      : html`${ico(ok ? 'ok' : 'error')}<span class="vh">${tRaw(ok ? 'setup.test_ok' : 'setup.test_failed')}</span>`,
  );
}

/** Message on the section; the raw reason sits expandable below it. */
/** @param {string} source @param {string} text @param {string} [details] @param {string[]} [fields] */
function sourceError(source, text, details = '', fields = []) {
  const box = G(`wiz-error-${source}`);
  if (!box) return;
  formError(box, text, fields);
  if (text && details && details !== text)
    insertHtml(
      box,
      'beforeend',
      html`<details class="error-details"><summary>${tRaw('list.details')}</summary><code>${details}</code></details>`,
    );
}

/**
 * The wizard only opens on its own while the start password still applies or the collection is empty.
 * Over a populated collection it would otherwise jump in right after rendering; there, the hint banner
 * about the Rebrickable key is enough.
 */
export async function checkSetup() {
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
  G('wiz-currency').value = accountCurrency;
  setupState.now = 0;
  setupState.saved = Object.fromEntries(Object.entries(d.sources || {}).map(([q, ok]) => [q, !!ok]));
  for (const [q, ok] of Object.entries(setupState.saved)) setStatus(q, ok ? true : null);
  render();
  G('setup-modal').classList.add('open');
  hideRbHint();
}

function close() {
  G('setup-modal').classList.remove('open');
}

async function finish() {
  close();
  const d = await api('POST', '/v2/settings/setup/complete');
  if (!d?.success) showError(d);
}

export function setupLater() {
  close();
  // Saved in the wizard, the checkmark is already there; the cache doesn't know yet.
  if (!G('wiz-status-rebrickable')?.classList.contains('ok')) showRbHint();
}

export function setupBack() {
  if (setupState.now > 0) {
    setupState.now--;
    render();
  }
}

export async function setupNext() {
  if (setupState.steps[setupState.now] === 'currency' && !(await saveCurrencyStep())) return;
  if (setupState.now < setupState.steps.length - 1) {
    setupState.now++;
    render();
    return;
  }
  await finish();
}

export async function setupPassword() {
  const newValue = G('wiz-pw-new').value,
    again = G('wiz-pw-repeat').value;
  const box = G('wiz-pw-error');
  formError(box, '');
  const rule = passwordRuleText(newValue);
  if (rule) {
    formError(box, rule, ['wiz-pw-new']);
    return;
  }
  if (newValue !== again) {
    formError(box, tRaw('settings.password.mismatch'), ['wiz-pw-repeat']);
    return;
  }
  const d = await withStepUp(
    proof => api('POST', '/v2/auth/change-password', { newPassword: newValue, ...proof }),
    'current',
  );
  if (!d) return;
  if (!d.success) {
    formError(box, d?.error || tRaw('settings.error'), ['wiz-pw-new']);
    return;
  }
  ['wiz-pw-new', 'wiz-pw-repeat'].forEach(id => {
    G(id).value = '';
  });
  toast(tRaw('setup.pw_done'), 'success');
  await setupNext();
}

/** The admin's own currency and the default for accounts created later, in one write: a
 * fresh installation holds no prices yet, so the switch needs no confirmation. */
async function saveCurrencyStep() {
  const value = G('wiz-currency').value;
  if (value === accountCurrency && setupState.currencySaved) return true;
  const d = await api('POST', '/v2/settings', { currency: value, default_currency: value });
  if (!d?.success) {
    formError(G('wiz-currency-error'), d?.error || tRaw('settings.error'), ['wiz-currency']);
    return false;
  }
  setupState.currencySaved = true;
  setAccountCurrency(value);
  return true;
}

/**
 * Save whatever is filled in (empty fields stay as they are), then test.
 * @param {string} source
 */
export async function setupSource(source) {
  const fields = SOURCE_FIELDS[source];
  if (!fields) return;
  /** @type {Record<string, string>} */
  const values = {};
  /** @type {string[]} */
  const empty = [];
  for (const [key, id] of Object.entries(fields)) {
    const v = G(id).value.trim();
    if (v) values[key] = v;
    else empty.push(id);
  }
  sourceError(source, '');
  // Empty and nothing saved: say so at the field, instead of letting the server report "not configured".
  if (empty.length && !setupState.saved[source]) {
    sourceError(source, tRaw(empty.length > 1 ? 'setup.fields_missing' : 'setup.key_missing'), '', empty);
    setStatus(source, null);
    return;
  }
  if (Object.keys(values).length && !(await saveSourceValues(source, fields, values, empty))) return;
  const d = await api('POST', '/v2/settings/test-source', { source: source });
  setStatus(source, !!d?.success);
  if (d?.success) {
    toast(tRaw('setup.test_ok'), 'success');
    return;
  }
  sourceTestFailed(source, fields, d);
}

/** @returns whether saving worked; a failure is already shown at the fields.
 * @param {string} source @param {Record<string, string>} fields @param {Record<string, string>} values
 * @param {string[]} empty */
async function saveSourceValues(source, fields, values, empty) {
  const s = await api('POST', '/v2/settings', values);
  if (!s?.success) {
    sourceError(source, s?.error || tRaw('settings.error'), '', Object.values(fields));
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
    reason || tRaw('settings.error'),
    details || '',
    d?.code === 'source_rejected' ? Object.values(fields) : [],
  );
}

/**
 * Last step: head to wherever the first set is created.
 * @param {string} target
 */
export function setupTarget(target) {
  const tab = (/** @type {string} */ name) => queryOne(`.ntab[data-tab="${name}"]`)?.click();
  if (target === 'catalog') tab('catalog');
  else {
    tab('gallery');
    // The file picker must open in the same click, otherwise the browser blocks it.
    if (target === 'csv') G('csv-file')?.click();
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
