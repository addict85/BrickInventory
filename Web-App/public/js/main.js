// Entry point of the page: the login and what it needs, nothing more. The app (shell, navigation, the
// building blocks of every view) is the part 'app' (app-entry.js), each view a part of its own
// (*-entry.js, views/<view>/*.js); they load once a session exists or a view first opens. The bundle
// script checks completeness from here, so every file under js/ is reachable from this entry.

// Core
import './core/styles.js';
import './core/escaping.js';
import './core/view-hooks.js';
import './core/view-state.js';
import './core/targets.js';
import './core/state.js';
import './core/load-guard.js';
import './core/storage.js';
import { loadAreaTexts, registerAreaTexts, restOfLanguage } from '../i18n.js';

// What the login page itself uses: the dispatcher, passkey login and a required second factor.
import './generic/actions.js';
import './views/profile/passkeys.js';
import './views/profile/second-factor.js';
import { startApp } from './views/login/session.js';

import { loadPart, partOfView, preloadPart, registerPart } from './core/on-demand.js';
import { VIEW } from './generic/route-names.js';
import { requestEarly } from './generic/early-requests.js';
import { offlineStart } from './generic/offline-start.js';

// The texts of those parts: one chunk per area and language (public/locales/<area>/<lang>.js); the area
// 'app' is what the delivered dictionary leaves out for the login page (i18n.js restOfLanguage).
registerAreaTexts((area, lang) => (area === 'app' ? restOfLanguage(lang) : import(`../locales/${area}/${lang}.js`)));
/** The part's texts first: its modules translate their templates as they load. @param {string} area @param {() => Promise<unknown>} load */
const withTexts = (area, load) => () => loadAreaTexts(area).then(load);

// The app after a login (session.js jumps to 'showApp').
registerPart(
  'app',
  withTexts('app', () => import('./app-entry.js')),
  [],
  [],
  ['showApp'],
);

// The views: page and code come with the first opening (generic/templates.js mountView). A handler or
// target named here loads only its part; anything else unknown loads them all (generic/actions.js).
registerPart(
  'gallery',
  () => import('./gallery-entry.js'),
  ['gallery'],
  ['loadGallery', 'renderGallery', 'sortSets', 'captureForSet', 'enterRbKeyFromAdd'],
);
registerPart(
  'setDetail',
  () => import('./views/gallery/set-detail.js'),
  [],
  ['openModal', 'reimportOpenSetParts', 'autosaveSet', 'quantityPerAccount', 'mQtyDec', 'mQtyInc'],
  ['setDetail'],
);
registerPart(
  'parts',
  () => import('./parts-entry.js'),
  ['parts'],
  ['loadParts', 'setCatFilter', 'setColorFilter', 'clearPartsFilter', 'importPartsCsv', 'updateColorDot'],
);
registerPart(
  'setItem',
  () => import('./views/parts/set-parts.js'),
  [],
  ['openSetFromItem', 'openSetItemDetail', 'closeSetItemDetail', 'savePartLocation'],
);
registerPart(
  'manualDetail',
  () => import('./views/parts/manual-detail.js'),
  [],
  ['openManDetail', 'closeManDetail', 'manQtyChange', 'manQtySave', 'savePartColor'],
  ['manualDetail'],
);
registerPart(
  'minifigs',
  () => import('./minifigs-entry.js'),
  ['minifigs'],
  ['loadMinifigs', 'deleteManualFig', 'filterFigs', 'renderFigsAll', 'importFigsCsv'],
);
registerPart(
  'wanted',
  () => import('./wanted-entry.js'),
  ['wanted'],
  [
    'loadWanted',
    'addWantedItem',
    'catalogToWanted',
    'deleteWantedItem',
    'takeOverWantedItem',
    'closeTakeover',
    'confirmTakeover',
    'importWantedCsv',
    'stopDeleteWantedItem',
    'openWantedDetail',
    'closeWantedDetail',
    'deleteWantedDetail',
    'takeOverWantedDetail',
    'wantedOwnerSelected',
  ],
);
registerPart(
  'profile',
  () => import('./views/profile/settings.js'),
  ['profile'],
  ['saveCurrency', 'saveState', 'setOwnDesign'],
);
registerPart('more', () => import('./views/more/markup.js'), ['more']);
// Finances (tables, value curve) and the catalog: a view each.
registerPart(
  'finances',
  () => import('./views/finances/finances.js'),
  ['finance'],
  ['loadFinance', 'finShowAll', 'finSearch', 'finSort', 'finFilter', 'loadPortfolioChart', 'setChartPeriod'],
);
registerPart(
  'catalog',
  () => import('./views/catalog/catalog.js').then(() => import('./views/catalog/catalog-detail.js')),
  ['catalog'],
  ['loadCatalogSets', 'openCatModal', 'closeCatModal', 'quickAddCatalogSet'],
);
// The build list's page; its PDF and BrickLink export follow at once, before a click needs them.
registerPart(
  'partslist',
  () => import('./views/partslist/build-list-set.js').then(() => loadPart('buildListExport')),
  ['partslist'],
  [
    'plAddSet',
    'plFillStock',
    'plGenerate',
    'plRemoveSet',
    'plReset',
    'plBackToSet',
    'plOpenAgain',
    'plReimport',
    'plShortfall',
  ],
);
registerPart(
  'buildListExport',
  () => import('./views/partslist/build-list-export.js'),
  [],
  ['plExportPdf', 'plExportBricklink'],
);

// Parts only some sessions open: each import() becomes its own chunk (on-demand.js).
registerPart(
  'admin',
  withTexts('admin', () => import('./admin-entry.js')),
  ['settings', 'monitor'],
);
registerPart(
  'setup',
  withTexts('setup', () => import('./setup-entry.js')),
);
registerPart(
  'vouchers',
  withTexts('vouchers', () => import('./vouchers-entry.js')),
  ['vouchers'],
);
registerPart('barcode', () => import('./views/gallery/barcode-reader.js'));
// Shares (menu): page and code come along on the first visit.
registerPart(
  'shares',
  () => import('./shares-entry.js'),
  ['shares'],
  ['createShare', 'extendShare', 'resendShare', 'revokeShare', 'sharePricesState'],
);
// Pages of the menu most sessions never open: markup and code come along on the first visit
// (views/<page>/markup.js). Their handlers live only in their markup, so naming them is a safety net.
registerPart(
  'alerts',
  () => import('./views/alerts/alerts.js'),
  ['alerts'],
  ['createAlert', 'changeAlertThreshold', 'importAlertsCsv', 'deleteAlert'],
);
registerPart(
  'locations',
  () => import('./views/locations/storage-locations.js'),
  ['locations'],
  ['createLocation', 'locationKeydown', 'renameLocation', 'deleteLocation', 'toggleLocationDefault'],
);
registerPart(
  'household',
  () => import('./views/household/household.js'),
  ['household'],
  [
    'copyHouseholdInvite',
    'createHouseholdInvite',
    'redeemHouseholdInvite',
    'unlinkHousehold',
    'unlinkFromParent',
    'dismissFormerLink',
  ],
);
registerPart('data', () => import('./views/data/data-export.js'), ['data']);
registerPart(
  'licenses',
  withTexts('licenses', () => import('./views/licenses/licenses.js')),
  [],
  ['openLicenses', 'closeLicenses'],
);
registerPart('trash', () => import('./views/trash/trash-view.js'), ['trash']);
registerPart('comparison', () => import('./views/comparison/markup.js'), ['comparison']);
registerPart(
  'app-pairing',
  () => import('./views/app/pairing.js'),
  ['app'],
  ['openDevices', 'rejectQrPairing', 'confirmQrPairing', 'showCompareCode'],
);
// Reading a BrickLink wanted list: from four import menus, on the first chosen file.
registerPart(
  'wantedXml',
  () => import('./views/wanted/wanted-xml.js'),
  [],
  ['wantedXmlSelected', 'rereadWantedXml', 'closeWantedXml', 'writeWantedXml'],
);

/**
 * The address's view opens right after the app: its chunks and the app's first answers are fetched now,
 * beside the session check, instead of after the app's code.
 */
function preloadAddressedView() {
  // Only the signed-in page names the parts' chunks; it is also the one whose app will ask for these.
  if (!document.getElementById('part-preloads')) return;
  requestEarly();
  const [first = '', second = ''] = /^#\/([^?]*)/.exec(location.hash)?.[1]?.split('/') ?? [];
  const setDetail = first === 'set' || second === 'set';
  const view = setDetail || !first ? 'gallery' : VIEW[first];
  const part = view ? partOfView(view) : undefined;
  if (part) preloadPart(part);
  if (setDetail) preloadPart('setDetail');
}

// Startup happens only after all modules have been evaluated.
preloadAddressedView();
startApp();
offlineStart();
