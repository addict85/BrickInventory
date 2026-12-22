// Entry point and load order of the bundle; every file under js/ is listed here or in a part's entry,
// because the bundle script checks completeness from the entry.

// Kern
import './core/styles.js';
import './core/escaping.js';
import { subscribe } from './core/events.js';
import './core/view-hooks.js';
import './core/view-state.js';
import './core/targets.js';
import './core/state.js';
import './core/load-guard.js';
import './core/storage.js';
import { loadAreaTexts, registerAreaTexts } from '../i18n.js';

// Building blocks
import './generic/dom.js';
import './generic/format.js';
import './generic/currencies.js';
import './components/set-suggest.js';
import './components/manual-items.js';
import './components/brick-colors.js';
import './components/set-commands.js';
import './components/build-list-state.js';
import './components/login-panels.js';
import './components/app-shell.js';
import './components/parts-filter.js';
import './components/parts-cards.js';
import './generic/lightbox.js';
import './generic/qr-loader.js';
import './components/set-instructions.js';
import './components/manual-acquisitions.js';
import './components/wanted-list.js';
import './generic/import-stream.js';
import './generic/progress-steps.js';

import './components/fig-cards.js';
import './generic/menus.js';
import './components/set-cards.js';
import './components/set-quantity.js';
import './components/price-alert-field.js';
import './generic/zoom-gestures.js';
import './generic/messages.js';
import './generic/connection.js';
import './generic/api.js';
import './generic/images.js';
import './generic/form.js';
import './components/account.js';
import './generic/dialogs.js';
import './components/progress.js';
import './components/job-names.js';
import './components/text-parts.js';

import './components/components.js';
import './generic/confirm-prompt.js';
import './generic/crosshair.js';
import './generic/time-axis.js';
import './generic/chart-axes.js';
import './components/charts.js';

// Views
import './components/detail-fields.js';
import './components/account-locations.js';
import './components/sets-table.js';
import './components/metrics.js';
import './views/gallery/collection.js';
import './views/gallery/set-add.js';
import './views/gallery/barcode-scan.js';
import './views/data/set-csv-import.js';
import './views/parts/parts.js';
import './views/parts/part-add.js';
import './views/profile/settings.js';
import './views/app/accesses.js';
import './views/minifigs/minifigs.js';
import './views/minifigs/fig-add.js';
import './views/gallery/set-detail.js';
import './generic/error-capture.js';
import './views/partslist/build-list.js';
import './views/shell/mobile.js';
import './views/shell/to-top.js';
import './generic/actions.js';
import './generic/pdfviewer.js';
import './components/purchase-price-display.js';
import './components/entry-state.js';
import './components/purchase-dialogs.js';
import './views/parts/manual-detail.js';
import './views/parts/set-parts.js';
import './components/account-filter.js';
import './generic/scrollbar.js';
import './views/wanted/wanted.js';
import './views/wanted/wanted-detail.js';
import './components/trash.js';
import './components/deletion.js';
import './views/profile/second-factor.js';
import './views/profile/passkeys.js';
import './generic/router.js';
import './views/shell/navigation.js';
import './views/shell/view-filters.js';
import './components/start-box.js';
import './components/mail-link.js';
import { startApp } from './views/login/session.js';

import { loadPart, registerPart } from './core/on-demand.js';
import { offlineStart } from './generic/offline-start.js';

// The texts of those parts: one chunk per area and language (public/locales/<area>/<lang>.js).
registerAreaTexts((area, lang) => import(`../locales/${area}/${lang}.js`));
/** The part's texts first: its modules translate their templates as they load. @param {string} area @param {() => Promise<unknown>} load */
const withTexts = (area, load) => () => loadAreaTexts(area).then(load);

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
  'app',
  () => import('./views/app/pairing.js'),
  ['app'],
  ['openDevices', 'rejectQrPairing', 'confirmQrPairing', 'showCompareCode'],
);
// Finances (tables, value curve) and the catalog: a view each, loaded when it first opens.
registerPart(
  'finances',
  () => import('./views/finances/finances.js'),
  ['finance'],
  ['loadFinance', 'finShowAll', 'finSearch', 'finSort', 'finFilter', 'loadPortfolioChart', 'setChartPeriod'],
);
registerPart(
  'catalog',
  () => Promise.all([import('./views/catalog/catalog.js'), import('./views/catalog/catalog-detail.js')]),
  ['catalog'],
  ['loadCatalogSets', 'openCatModal', 'closeCatModal', 'quickAddCatalogSet'],
);
// Fetched right after sign-in, not at startup: the page is usable first, and a tab opened later while
// offline still finds its code (its own error state instead of nothing).
subscribe('appShown', () => {
  for (const part of ['finances', 'catalog']) loadPart(part).catch(e => console.warn('[main] part not loaded:', e));
});
// PDF and BrickLink export of the build list: loaded with the build list's page, before a click needs it.
registerPart(
  'buildListExport',
  () => import('./views/partslist/build-list-export.js'),
  ['partslist'],
  ['plExportPdf', 'plExportBricklink'],
);
// Reading a BrickLink wanted list: from four import menus, on the first chosen file.
registerPart(
  'wantedXml',
  () => import('./views/wanted/wanted-xml.js'),
  [],
  ['wantedXmlSelected', 'rereadWantedXml', 'closeWantedXml', 'writeWantedXml'],
);

// Startup happens only after all modules have been evaluated.
startApp();
offlineStart();
