// The app after a login: replaces the login mask, loads what every view needs (names, default
// condition, household members, open price alerts) and applies the address.
import { stored } from '../core/storage.js';
import { emit } from '../core/events.js';
import { LANG, applyLang, setLangValue, tRaw } from '../../i18n.js';
import { api } from '../generic/api.js';
import { G, queryAll } from '../generic/dom.js';
import { applyTheme, initDefaultCondition, showUsernames, showRbHint, _updateLangSelect } from './account.js';
import { setSettingsSnapshot, setAccountCurrency, loggedInAccount } from '../core/state.js';
import { routeOnStart } from '../generic/router.js';
import { removeStartupScaffold } from './start-box.js';
import { gibCheckOnLoad } from './progress.js';
import { loadHouseholdMembers } from './account-locations.js';
import { showOpenAlerts } from './price-alert-field.js';
import { loadPart } from '../core/on-demand.js';
import { jumpTo } from '../core/targets.js';
import { DEFAULT_CURRENCY } from '../generic/currencies.js';
import { reportTo } from '../generic/error-capture.js';

export function showApp() {
  emit('appShown');
  setTimeout(() => {
    gibCheckOnLoad();
  }, 1000);
  G('login-screen').hidden = true;
  G('app').hidden = false;
  // The wizard is for a fresh installation and only for administrators; others never load it.
  if (loggedInAccount?.isAdmin) loadPart('setup').then(() => jumpTo('setupWizard'), reportTo('app-shell'));
  showUsernames();
  initDefaultCondition();
  // Account selection when capturing — stays hidden if there is nothing to choose.
  const household = loadHouseholdMembers();
  // Price alerts fired since the last visit — the counterpart to the Android app's hourly fetch.
  showOpenAlerts();
  // ?set=<number> opens the set directly (button of the price alert mail). Here and not on load, because only
  // here a session exists. Opening happens via the address #/set/…: routeOnStart() below closes every
  // dialog the address does not name. The parameter is dropped, so that F5 does not redeem a link again.
  const setFromLink = new URLSearchParams(location.search).get('set');
  if (setFromLink) history.replaceState({}, '', `${location.pathname}#/set/${encodeURIComponent(setFromLink)}`);
  // Apply saved language immediately (from localStorage) so static elements translate before server responds
  setLangValue(stored.get('bim_lang') || LANG);
  applyLang(LANG, false);
  // Load settings — also picks up server-stored language preference
  const settings = api('GET', '/v2/settings/raw').then(d => {
    if (d.success && d.settings) {
      setSettingsSnapshot(d.settings);
      setAccountCurrency(d.settings.currency || DEFAULT_CURRENCY);
      applyTheme(d.settings.app_theme);
      // The server's language wins (explicit choice); update localStorage too
      const srvLang = d.settings.language;
      // Also a language not loaded yet: applyLang loads it.
      if (srvLang === 'de' || srvLang === 'en') {
        if (srvLang !== LANG) applyLang(srvLang, false);
        stored.set('bim_lang', srvLang);
      }
    }
    _updateLangSelect();
  });
  // The server administration, like monitoring, only for admins: for everyone else it would be empty.
  if (loggedInAccount?.isAdmin) {
    const ns = G('ntab-settings');
    if (ns) ns.hidden = false;
  }
  if (loggedInAccount?.isAdmin) {
    queryAll('.admin-only').forEach(el => {
      el.hidden = false;
    });
    const nm = G('ntab-monitor');
    if (nm) {
      nm.hidden = false;
      const lbl = nm.querySelector('.tab-label');
      if (lbl) lbl.textContent = tRaw('nav.monitoring');
    }
    G('usermgmt').hidden = false;
    ['bl-ao', 'rb-ao', 'bs-ao'].forEach(id => {
      const el = G(id);
      if (el) el.hidden = true;
    });
    const gg = G('global-settings-grid');
    if (gg) gg.hidden = false;
    const gl = G('global-settings-label');
    if (gl) gl.hidden = false;
  } else {
    ['bl-ck', 'bl-cs', 'bl-tok', 'bl-ts', 'rb-key', 'bs-key', 'lim-rb', 'lim-bl', 'lim-bs'].forEach(id => {
      const el = G(id);
      if (el) {
        el.disabled = true;
        if (el.type !== 'number') el.placeholder = tRaw('settings.admins_only_ph');
      }
    });
    G('btn-sav-bl').disabled = true;
    G('btn-sav-rb').disabled = true;
    G('btn-sav-bs').disabled = true;
  }
  // Without a Rebrickable key a banner points it out once per session instead of a jump into the settings.
  // Settings before amounts: otherwise prices briefly show in the default currency and then jump.
  const bandDecided = settings.catch(reportTo('app-shell')).finally(() => {
    if (loggedInAccount?.isAdmin) showRbHint();
    emit('collectionLoad');
  });
  // The skeleton covers the app until banner and account filter are settled: otherwise the header slid down by the
  // banner while loading and the search field shrank by the account selection. If the server does not answer, after 2.5 s.
  Promise.race([Promise.allSettled([bandDecided, household]), new Promise(r => setTimeout(r, 2500))]).then(
    removeStartupScaffold,
  );
  routeOnStart();
  emit('appRouted');
}
