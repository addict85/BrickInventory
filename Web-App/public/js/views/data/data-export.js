// The export buttons of „Import und Export“. An empty account has nothing to export: a ZIP of five empty
// files looks like a failed export, so the page says so instead of offering the buttons.
// Its own part (main.js): the page's markup first, so the fields exist when this module runs.
import './markup.js';
import { api } from '../../generic/api.js';
import { registerView } from '../../core/view-hooks.js';

/** @param {string} selector @param {boolean} hidden */
const hide = (selector, hidden) => {
  for (const el of document.querySelectorAll(selector)) if (el instanceof HTMLElement) el.hidden = hidden;
};

async function showExportState() {
  const [stats, wanted, alerts] = await Promise.all([
    api('GET', '/v2/stats'),
    api('GET', '/v2/wanted?page_size=1'),
    api('GET', '/v2/alerts'),
  ]);
  const s = stats?.success ? stats.stats : null;
  // Without a clear answer the buttons stay: hiding them on a failed request would hide real data.
  if (!s || !wanted?.success || !alerts?.success) {
    show(true, true);
    return;
  }
  const sets = s.total_sets > 0;
  const listed = (wanted.total || 0) + (alerts.alerts?.length || 0);
  show(sets || s.total_parts > 0 || s.total_minifigs > 0 || listed > 0, sets);
}

/** @param {boolean} anything @param {boolean} sets */
function show(anything, sets) {
  hide('#data-export-zip', !anything);
  hide('[data-export-sets]', !sets);
  hide('#data-export-empty', anything);
}

registerView('data', { open: showExportState });
