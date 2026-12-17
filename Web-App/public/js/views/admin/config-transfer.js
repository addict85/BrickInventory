// The settings as a file: export for the own account (and, for administrators, the installation)
// and import of such a file; secrets never travel along.
import { registerActions } from '../../core/registry.js';
import { tRaw } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { G, setTone } from '../../generic/dom.js';
import { toast } from '../../generic/messages.js';
import { setSettingsSnapshot } from '../../core/state-store.js';
import { runView } from '../../core/view-hooks.js';

// ── CONFIG EXPORT / IMPORT ───────────────────────────────────
G('btn-cfg-export').onclick = async () => {
  const a = document.createElement('a');
  a.href = '/api/v2/settings/export';
  a.download = `brickinventory-manager-config-${new Date().toISOString().substring(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
};

async function importConfig() {
  const fi = G('cfg-import-file');
  const file = fi.files?.[0];
  if (!file) return;
  const st = G('cfg-import-status');
  st.textContent = tRaw('settings.importing');
  const fd = new FormData();
  fd.append('file', file);
  try {
    const d = await api('POST', '/v2/settings/import', fd);
    if (d.success) {
      // Which SMTP values the file carried is shown here: they are only ever set in the form.
      const smtp = (d.smtp_skipped || []).join(', ');
      st.textContent = tRaw('settings.imported_note', {
        n: d.imported,
        note: [tRaw(`settings.import_scope.${d.scope}`), smtp].filter(Boolean).join(': '),
      });
      setTone(st, 'ok');
      toast(tRaw('admin.config_imported'), 'success');
      // The import never takes over sensitive values (the export leaves them out too); which ones, is shown here.
      if (d.smtp_skipped?.length) toast(tRaw('settings.smtp_skipped', { keys: d.smtp_skipped.join(', ') }), 'info');
      // Without the cached snapshot, so the tab shows what the import wrote.
      setSettingsSnapshot(null);
      runView('settings', 'open');
    } else {
      st.textContent = d.error || tRaw('settings.error');
      setTone(st, 'error');
    }
  } catch {
    st.textContent = tRaw('common.network_error');
  }
  fi.value = '';
}

registerActions({ importConfig });
