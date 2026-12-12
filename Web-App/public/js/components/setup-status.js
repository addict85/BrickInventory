import { registerActions } from '../core/registry.js';
import { tRaw, locale } from '../../i18n.js';
import { api } from '../generic/api.js';
import { G } from '../generic/dom.js';
import { toast } from '../generic/messages.js';
import { viewState } from '../core/view-state.js';
import { registerTarget } from '../core/targets.js';

// ═══ Setup status (server: routes/api/setup.ts) ═
// The login page checks with this what is still missing before the first account, and
// explains installing the root certificate. The response carries only flags and the public
// certificate (src/profile/setupStatus.ts) — no accounts, no keys.

/** Order of the checks; the texts sit as fixed keys next to them, so every i18n key can be found by
 * searching. */
const STEPS = [
  { id: 'database', name: 'es.step.database', hint: 'es.hint.database' },
  { id: 'base_url', name: 'es.step.basis_url', hint: 'es.hint.basis_url' },
  { id: 'https', name: 'es.step.https', hint: 'es.hint.https' },
  { id: 'ca', name: 'es.step.ca', hint: 'es.hint.ca' },
  { id: 'account', name: 'es.step.account', hint: 'es.hint.account' },
  { id: 'source', name: 'es.step.source', hint: 'es.hint.source' },
];

const setupStatusState = viewState(() => ({
  built: false,
}));

/** Built once: text instead of markup, so the label comes from i18n and no path assembles HTML. */
function buildRows() {
  if (setupStatusState.built) return;
  const list = G('es-list');
  for (const s of STEPS) {
    const row = document.createElement('li');
    row.className = 'es-row';
    row.id = 'es-' + s.id;
    const dot = document.createElement('span');
    dot.className = 'es-dot';
    dot.setAttribute('aria-hidden', 'true');
    const name = document.createElement('span');
    name.textContent = tRaw(s.name);
    const value = document.createElement('span');
    value.className = 'es-value';
    const hint = document.createElement('span');
    hint.className = 'es-hint';
    hint.textContent = tRaw(s.hint);
    row.append(dot, name, value, hint);
    list.append(row);
  }
  setupStatusState.built = true;
}

/** @param {string} id @param {{ ok: boolean, required: boolean } | undefined} state */
function showStep(id, state) {
  const row = G('es-' + id);
  if (!row) return;
  row.hidden = !state;
  if (!state) return;
  row.classList.toggle('ok', !!state.ok);
  // Red only for what blocks operation; a missing optional step (HTTPS, root certificate) is amber.
  row.classList.toggle('missing', !state.ok && state.required);
  row.classList.toggle('optional', !state.ok && !state.required);
  const value = /** @type {HTMLElement | null} */ (row.querySelector('.es-value'));
  // The state shows as text next to it: the colour alone says nothing.
  if (value) value.textContent = tRaw(state.ok ? 'es.ok' : state.required ? 'es.missing' : 'es.optional_missing');
}

/** @param {{ done: boolean, steps: { id: string, ok: boolean, required: boolean }[], ca: { existing: boolean, fp_hex?: string, cert_sha256?: string, valid_until?: string } }} d */
function show(d) {
  const banner = G('es-banner');
  banner.hidden = false;
  banner.classList.toggle('done', !!d.done);
  banner.textContent = tRaw(d.done ? 'es.done' : 'es.open');

  buildRows();
  G('es-list').hidden = !!d.done;
  for (const s of STEPS)
    showStep(
      s.id,
      (d.steps || []).find(x => x.id === s.id),
    );

  G('es-ca-fp').textContent = d.ca?.existing ? d.ca.cert_sha256 || d.ca.fp_hex || '' : tRaw('es.ca_none');
  G('es-ca-time').textContent = d.ca?.valid_until
    ? tRaw('es.ca_until', { date: new Date(d.ca.valid_until).toLocaleDateString(locale()) })
    : '';
  G('es-ca-link').hidden = !d.ca?.existing;
}

async function load() {
  const banner = G('es-banner');
  banner.hidden = false;
  banner.classList.remove('done');
  banner.textContent = tRaw('es.loading');
  const d = await api('GET', '/v2/setup/state');
  if (!d?.success) {
    banner.textContent = tRaw('es.error');
    toast(d?.error || tRaw('es.error'), 'error');
    return;
  }
  show(d);
}

/** The button belongs to the initial setup: once Rebrickable or BrickLink is configured, it
 * disappears. Without a response it stays visible — in that case the check itself is what helps. */
export async function setupCheckButtonRefresh() {
  const button = G('btn-setup-check');
  if (!button) return;
  const d = await api('GET', '/v2/setup/state');
  button.hidden = !!(d?.success && d.configured === true);
  const hint = G('setup-check-hint');
  if (hint) hint.hidden = button.hidden;
}

export async function checkSetup() {
  G('setup-status-modal').classList.add('open');
  await load();
}

export async function setupStatusNew() {
  await load();
}

export function closeSetupStatus() {
  G('setup-status-modal').classList.remove('open');
}

registerActions({ checkSetup, setupStatusNew, closeSetupStatus });
registerTarget({ setupCheckButton: setupCheckButtonRefresh });
