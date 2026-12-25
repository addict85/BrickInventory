// The filters above a list that reload only that list: clear all (empty state without hits),
// storage location, account choice; and a language change rebuilds the open tab.
import { registerActions } from '../../core/registry.js';
import { byId } from '../../generic/dom.js';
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
    byId('gs').value = '';
    byId('gtheme').value = '';
    setLocationMode('gallery', '');
    if (byId('storage-gallery')) byId('storage-gallery').value = '';
    emit('collectionLoad', { filterOnly: true });
  } else runView(view, 'reset');
  reportFilter();
}

/**
 * Only the affected view; in the parts tab both lists, or the filter would apply to one half.
 * @param {string} view
 */
function onStorageChange(view) {
  const el = byId('storage-' + view);
  if (!el) return;
  setLocationMode(view, el.value);
  if (view === 'gallery') emit('collectionLoad', { filterOnly: true });
  if (view === 'parts') runView('parts', 'reload');
}

/**
 * Only the affected view: reloading all four would fetch prices for views nobody looks at.
 * @param {string} view
 */
function onScopeChange(view) {
  const el = byId('scope-' + view);
  if (!el) return;
  setScopeMode(view, el.value);
  collectionSubtitle(view);
  if (view === 'gallery') emit('collectionLoad');
  // Parts and minifigures each reload TWO lists (from sets, captured by hand): their 'reload' hook.
  else runView(view, 'reload');
}

// A language change rebuilds the open view, whose texts come from script; the gallery only redraws
// (a reload emptied the grid in between).
subscribe('languageChanged', ({ realSwitch }) => {
  if (!realSwitch) return;
  const active = document.querySelector('.tab.active')?.id.replace(/^tab-/, '');
  if (active === 'gallery') emit('collectionDraw');
  else if (active) runView(active, 'reload');
});

registerActions({ resetFilter, onScopeChange, onStorageChange });
