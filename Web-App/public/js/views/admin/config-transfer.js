// The settings as a file: export for the own account (and, for administrators, the installation)
// and import of such a file; secrets never travel along.
import { registerActions } from '../../core/registry.js';
import { tText } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { byId, setTone } from '../../generic/dom.js';
import { withAdminStepUp } from '../../generic/confirm-prompt.js';
import { toast } from '../../generic/messages.js';
import { setSettingsSnapshot } from '../../core/state-store.js';
import { runView } from '../../core/view-hooks.js';

// ── CONFIG EXPORT / IMPORT ───────────────────────────────────
byId('btn-cfg-export').onclick = async () => {
  const a = document.createElement('a');
  a.href = '/api/v2/settings/export';
  a.download = `brickinventory-manager-config-${new Date().toISOString().substring(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
};

/** A form carries only text, so the passkey's answer goes as JSON.
 * @param {File} file @param {Record<string, unknown>} proof */
function importForm(file, proof) {
  const fd = new FormData();
  for (const [name, value] of Object.entries(proof))
    fd.append(name, typeof value === 'string' ? value : JSON.stringify(value));
  fd.append('file', file);
  return fd;
}

async function importConfig() {
  const fi = byId('cfg-import-file');
  const file = fi.files?.[0];
  if (!file) return;
  const st = byId('cfg-import-status');
  st.textContent = tText('settings.importing');
  try {
    const d = await withAdminStepUp(proof => api('POST', '/v2/settings/import', importForm(file, proof)));
    if (!d) {
      st.textContent = '';
    } else if (d.success) {
      // Which SMTP values the file carried is shown here: they are only ever set in the form.
      const smtp = (d.smtp_skipped || []).join(', ');
      st.textContent = tText('settings.imported_note', {
        n: d.imported,
        note: [tText(`settings.import_scope.${d.scope}`), smtp].filter(Boolean).join(': '),
      });
      setTone(st, 'ok');
      toast(tText('admin.config_imported'), 'success');
      // The import never takes over sensitive values (the export leaves them out too); which ones, is shown here.
      if (d.smtp_skipped?.length) toast(tText('settings.smtp_skipped', { keys: d.smtp_skipped.join(', ') }), 'info');
      // Without the cached snapshot, so the tab shows what the import wrote.
      setSettingsSnapshot(null);
      runView('settings', 'open');
    } else {
      st.textContent = d.error || tText('settings.error');
      setTone(st, 'error');
    }
  } catch {
    st.textContent = tText('common.network_error');
  }
  fi.value = '';
}

registerActions({ importConfig });
