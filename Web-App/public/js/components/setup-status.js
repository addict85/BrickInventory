import { registerActions } from '../core/registry.js';
import { tText, languageLocale } from '../../i18n.js';
import { api } from '../generic/api.js';
import { byId, queryOne } from '../generic/dom.js';
import { toast } from '../generic/messages.js';
import { loggedInAccount } from '../core/state.js';
import { viewState } from '../core/view-state.js';
import { registerTarget } from '../core/targets.js';
// The login page opens this dialog before the app part with the keyboard handling of all dialogs is there.
import '../generic/dialogs.js';

// Setup status (routes/api/setup.ts): what is missing before the first account; only flags and the
// public certificate, no accounts or keys.

/** Order of the checks; the texts sit as fixed keys next to them, so every i18n key can be found by
 * searching. */
const STEPS = [
  { id: 'database', name: 'es.step.database', hint: 'es.hint.database' },
  { id: 'base_url', name: 'es.step.basis_url', hint: 'es.hint.basis_url' },
  { id: 'https', name: 'es.step.https', hint: 'es.hint.https' },
  { id: 'ca', name: 'es.step.ca', hint: 'es.hint.ca' },
  { id: 'tls_proof', name: 'es.step.tls_proof', hint: 'es.hint.tls_proof' },
  // Only an administrator learns whether the start password was replaced (accountConfigured() on the server).
  { id: 'account', name: 'es.step.account_exists', adminName: 'es.step.account', hint: 'es.hint.account' },
  { id: 'source', name: 'es.step.source', hint: 'es.hint.source' },
];

const setupStatusState = viewState(() => ({
  built: false,
}));

/** A prefix of its own: the page already names the section on the root certificate es-ca. @param {string} id */
const rowId = id => `es-row-${id}`;

/** Built once: text instead of markup, so the label comes from i18n and no path assembles HTML. */
function buildRows() {
  if (setupStatusState.built) return;
  const list = byId('es-list');
  for (const s of STEPS) {
    const row = document.createElement('li');
    row.className = 'es-row';
    row.id = rowId(s.id);
    const dot = document.createElement('span');
    dot.className = 'es-dot';
    dot.setAttribute('aria-hidden', 'true');
    const name = document.createElement('span');
    name.className = 'es-name';
    const value = document.createElement('span');
    value.className = 'es-value';
    const hint = document.createElement('span');
    hint.className = 'es-hint';
    hint.textContent = tText(s.hint);
    row.append(dot, name, value, hint);
    list.append(row);
  }
  setupStatusState.built = true;
}

/** @param {string} id @param {{ ok: boolean, required: boolean } | undefined} state */
function showStep(id, state) {
  const row = byId(rowId(id));
  if (!row) return;
  row.hidden = !state;
  if (!state) return;
  row.classList.toggle('ok', !!state.ok);
  // Red only for what blocks operation; a missing optional step (HTTPS) is amber.
  row.classList.toggle('missing', !state.ok && state.required);
  row.classList.toggle('optional', !state.ok && !state.required);
  const value = queryOne('.es-value', row);
  // The state shows as text next to it: the colour alone says nothing.
  if (value) value.textContent = tText(state.ok ? 'es.ok' : state.required ? 'es.missing' : 'es.optional_missing');
}

/** @param {{ done: boolean, steps: { id: string, ok: boolean, required: boolean }[], ca: { existing: boolean, fp_hex?: string, cert_sha256?: string, valid_until?: string } }} d */
function show(d) {
  const banner = byId('es-banner');
  banner.hidden = false;
  banner.classList.toggle('done', !!d.done);
  banner.textContent = tText(d.done ? 'es.done' : 'es.open');

  buildRows();
  byId('es-list').hidden = !!d.done;
  for (const s of STEPS) {
    const name = queryOne('.es-name', byId(rowId(s.id)));
    if (name) name.textContent = tText((loggedInAccount?.isAdmin && s.adminName) || s.name);
    showStep(
      s.id,
      (d.steps || []).find(x => x.id === s.id),
    );
  }

  // Without a CA of its own there is nothing to install: the reverse proxy shows a certificate every device knows.
  byId('es-ca').hidden = !d.ca?.existing && !(d.steps || []).some(s => s.id === 'ca');
  byId('es-ca-fp').textContent = d.ca?.existing ? d.ca.cert_sha256 || d.ca.fp_hex || '' : tText('es.ca_none');
  byId('es-ca-time').textContent = d.ca?.valid_until
    ? tText('es.ca_until', { date: new Date(d.ca.valid_until).toLocaleDateString(languageLocale()) })
    : '';
  byId('es-ca-link').hidden = !d.ca?.existing;
}

async function load() {
  const banner = byId('es-banner');
  banner.hidden = false;
  banner.classList.remove('done');
  banner.textContent = tText('es.loading');
  const d = await api('GET', '/v2/setup/state');
  if (!d?.success) {
    banner.textContent = tText('es.error');
    toast(d?.error || tText('es.error'), 'error');
    return;
  }
  show(d);
}

/** Opens the status dialog; the login page's button asks for it (login-panels.js). */
async function openSetupStatus() {
  byId('setup-status-modal').classList.add('open');
  await load();
}

async function setupStatusNew() {
  await load();
}

function closeSetupStatus() {
  byId('setup-status-modal').classList.remove('open');
}

registerActions({ setupStatusNew, closeSetupStatus });
registerTarget({ setupStatus: openSetupStatus });
