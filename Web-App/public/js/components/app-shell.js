// The app after a login: replaces the login mask, loads what every view needs (names, default
// condition, household members, open price alerts) and applies the address.
import { stored } from '../core/storage.js';
import { emit } from '../core/events.js';
import { LANG, LANGUAGES, applyLang, setLangValue, tText } from '../../i18n.js';
import { api } from '../generic/api.js';
import { earlySettings } from '../generic/early-requests.js';
import { byId, queryAll } from '../generic/dom.js';
import { applyTheme, initDefaultCondition, showUsernames, showRbHint, _updateLangSelect } from './account.js';
import { loggedInAccount } from '../core/state.js';
import { setSettingsSnapshot, setAccountCurrency } from '../core/state-store.js';
import { routeOnStart } from '../generic/router.js';
import { removeStartupScaffold } from './start-box.js';
import { parkLoginScreen } from './login-panels.js';
import { importBarCheckOnLoad } from './progress.js';
import { loadHouseholdMembers } from './account-locations.js';
import { showOpenAlerts } from './price-alert-field.js';
import { askStatsAhead } from './metrics.js';
import { loadPart, viewReady } from '../core/on-demand.js';
import { jumpTo, registerTarget } from '../core/targets.js';
import { afterPaint, whenIdle, yieldToMain } from '../core/main-thread.js';
import { DEFAULT_CURRENCY } from '../generic/currencies.js';
import { reportTo } from '../generic/error-capture.js';
import { warmFormats } from '../generic/format.js';

function showApp() {
  emit('appShown');
  setTimeout(() => {
    importBarCheckOnLoad();
  }, 1000);
  parkLoginScreen();
  byId('app').hidden = false;
  showUsernames();
  // Account selection when capturing — stays hidden if there is nothing to choose.
  const household = loadHouseholdMembers();
  // Price alerts fired since the last visit — the counterpart to the Android app's hourly fetch.
  showOpenAlerts();
  // ?set=<number> (price alert mail) opens the set here, where a session exists; dropped afterwards so F5
  // does not redeem it again. routeOnStart() closes every dialog the address does not name.
  const setFromLink = new URLSearchParams(location.search).get('set');
  if (setFromLink) history.replaceState({}, '', `${location.pathname}#/set/${encodeURIComponent(setFromLink)}`);
  // Apply saved language immediately (from localStorage) so static elements translate before server responds
  setLangValue(stored.get('bim_lang') || LANG);
  applyLang(LANG, false);
  // Load settings — also picks up server-stored language preference
  const settings = earlySettings().then(d => {
    if (d.success && d.settings) {
      setSettingsSnapshot(d.settings);
      initDefaultCondition(d.effective_condition);
      setAccountCurrency(d.settings.currency || DEFAULT_CURRENCY);
      applyTheme(d.settings.app_theme);
      // The server's language wins (explicit choice); update localStorage too
      const srvLang = d.settings.language;
      // Also a language not loaded yet: applyLang loads it.
      if (srvLang && LANGUAGES.includes(srvLang)) {
        if (srvLang !== LANG) applyLang(srvLang, false);
        stored.set('bim_lang', srvLang);
      }
    }
    _updateLangSelect();
  });
  // The server administration, like monitoring, only for admins: for everyone else it would be empty.
  if (loggedInAccount?.isAdmin) {
    const ns = byId('ntab-settings');
    if (ns) ns.hidden = false;
  }
  if (loggedInAccount?.isAdmin) {
    queryAll('.admin-only').forEach(el => {
      el.hidden = false;
    });
    const nm = byId('ntab-monitor');
    if (nm) {
      nm.hidden = false;
      const lbl = nm.querySelector('.tab-label');
      if (lbl) lbl.textContent = tText('nav.monitoring');
    }
  }
  routeInNextTask(settings, household).catch(reportTo('app-shell'));
}

/**
 * The address is applied in a task of its own: on a phone the shell, the view and the set dialog together
 * were one long task. A set dialog the address opens is drawn and painted before the collection behind
 * it loads, so the two do not share their tasks either.
 * @param {Promise<void>} settings @param {Promise<unknown>} household
 */
async function routeInNextTask(settings, household) {
  await yieldToMain();
  const dialog = routeOnStart();
  emit('appRouted');
  // Asked now, the figures are there when the collection's page mounts, behind a set dialog long after.
  if (collectionShown()) askStatsAhead();
  warmFormats().catch(reportTo('app-shell'));
  // The wizard is for a fresh installation and only for administrators; others never load it. Its part
  // loads only while the setup is open; asked after routing, which closes every dialog the address does not name.
  if (loggedInAccount?.isAdmin)
    api('GET', '/v2/settings/setup')
      .then(d => (d?.success && d.open ? loadPart('setup').then(() => jumpTo('setupWizard')) : undefined))
      .catch(reportTo('app-shell'));
  const collectionTurn = dialog === undefined ? Promise.resolve() : dialogPainted(dialog);
  // Without a Rebrickable key a banner points it out once per session instead of a jump into the settings.
  // Settings before amounts: otherwise prices briefly show in the default currency and then jump.
  const bandDecided = settings.catch(reportTo('app-shell')).finally(() => {
    if (loggedInAccount?.isAdmin) showRbHint();
  });
  // The skeleton covers the app until banner and account filter are settled: otherwise the header slid down by the
  // banner while loading and the search field shrank by the account selection. If the server does not answer, after 2.5 s.
  Promise.race([Promise.allSettled([bandDecided, household]), new Promise(r => setTimeout(r, 2500))]).then(
    removeStartupScaffold,
  );
  await collectionTurn;
  // The collection's page and code load at once; its sets wait for the settings above.
  if (!collectionShown()) return;
  const page = viewReady('gallery');
  page.catch(reportTo('app-shell'));
  await bandDecided;
  if (collectionShown()) page.then(() => emit('collectionLoad'), reportTo('app-shell'));
}

/** The dialog has its content on screen and the main thread is free again; at the latest after 4 s.
 * @param {unknown} opening */
function dialogPainted(opening) {
  const drawn = Promise.resolve(opening).then(afterPaint, afterPaint);
  return Promise.race([drawn.then(() => whenIdle()), new Promise(r => setTimeout(r, 4000))]);
}

/** The address may have opened another view; then the collection loads only when someone opens it. */
const collectionShown = () => !!byId('tab-gallery')?.classList.contains('active');

registerTarget({ showApp });
