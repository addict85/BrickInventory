// The filters above a list that reload only that list: clear all (empty state without hits),
// storage location, account choice; and a language change rebuilds the open tab.
import { registerActions } from '../../core/registry.js';
import { G } from '../../generic/dom.js';
import { runView } from '../../core/view-hooks.js';
import { reportFilter } from '../../generic/router.js';
import { setLocationMode, setScopeMode } from '../../components/account-filter.js';
import { collectionSubtitle } from '../../components/account-locations.js';
import { subscribe, emit } from '../../core/events.js';

/**
 * Clear all filters of a view (button in the empty state without hits).
 * @param {string} view
 */
function resetFilter(view) {
  if (view === 'gallery') {
    G('gs').value = '';
    G('gtheme').value = '';
    setLocationMode('gallery', '');
    if (G('storage-gallery')) G('storage-gallery').value = '';
    emit('collectionLoad');
  } else runView(view, 'reset');
  reportFilter();
}

/**
 * Switch — reloads ONLY the affected view, as with the account filter.
 *
 * In the parts tab BOTH lists: since the storage location filter also hits the manually captured parts
 * (manualPartsList), switching without loadManualParts() would be a half-applied filter — at the top
 * unfiltered, at the bottom filtered. The same reasoning as for onScopeChange() below.
 * @param {string} view
 */
export function onStorageChange(view) {
  const el = G('storage-' + view);
  if (!el) return;
  setLocationMode(view, el.value);
  if (view === 'gallery') emit('collectionLoad');
  if (view === 'parts') runView('parts', 'reload');
}

/**
 * Switch — reloads ONLY the affected view.
 *
 * The choice applies per view; reloading all four at the same time would touch three views nobody
 * is looking at right now, and trigger price fetches along the way.
 * @param {string} view
 */
export function onScopeChange(view) {
  const el = G('scope-' + view);
  if (!el) return;
  setScopeMode(view, el.value);
  collectionSubtitle(view);
  if (view === 'gallery') emit('collectionLoad');
  else if (view === 'finance') emit('financesLoad');
  // Parts and minifigures each reload TWO lists (from sets, captured by hand): their 'reload' hook.
  else runView(view, 'reload');
}

// A real language change rebuilds the open view, also the pages behind the menu (profile, trash …):
// their texts are drawn by script and would stay in the old language until the next visit. The gallery
// is only redrawn: a reload emptied the grid in between.
subscribe('languageChanged', ({ realSwitch }) => {
  if (!realSwitch) return;
  const active = document.querySelector('.tab.active')?.id.replace(/^tab-/, '');
  if (active === 'finance') emit('financesLoad');
  else if (active === 'gallery') emit('collectionDraw');
  else if (active) runView(active, 'reload');
});

registerActions({ resetFilter, onScopeChange, onStorageChange });
