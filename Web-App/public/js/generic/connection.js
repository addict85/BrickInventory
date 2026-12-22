import { tRaw } from '../../i18n.js';
import { toast } from './messages.js';
import { fmtDate } from './format.js';
import { viewState } from '../core/view-state.js';

const connectionState = viewState(() => ({
  // The API wrapper reports every response here; the views know nothing about it. Offline the banner says
  // the page shows a state from a given time, or old numbers pass for current.
  /** @type {Date | null} */
  lastResponse: null,
  offline: false,
  /** @type {MutationObserver|null} */
  lockObserver: null,
}));

/** @param {boolean} reachable */
export function showConnection(reachable) {
  if (reachable && typeof navigator !== 'undefined' && navigator.onLine === false) reachable = false;
  const band = typeof document !== 'undefined' ? document.getElementById('offline-band') : null;
  if (!band) return;
  if (reachable) {
    if (connectionState.offline) toast(tRaw('net.back'), 'success');
    if (connectionState.offline) lockWrites(false);
    // Whatever could not load without network now loads by itself.
    if (connectionState.offline)
      document.querySelectorAll('.tab.active .error-state [data-reading]').forEach(k => {
        /** @type {HTMLElement} */ (k).click();
      });
    connectionState.offline = false;
    band.hidden = true;
    return;
  }
  connectionState.offline = true;
  const today =
    connectionState.lastResponse && new Date(connectionState.lastResponse).toDateString() === new Date().toDateString();
  const since = today
    ? tRaw('net.today', { time: fmtDate(connectionState.lastResponse, 'time') })
    : fmtDate(connectionState.lastResponse, 'datetime');
  // The app page keeps its "Why?" next to the text; the share page's band is the text itself.
  const text = band.querySelector('.offline-text') || band;
  text.textContent =
    (connectionState.lastResponse ? tRaw('net.offline_since', { time: since }) : tRaw('net.offline')) +
    ' ' +
    // The page may name its own consequence: a share's guest has no changes to lock (views/share.html).
    tRaw(band.dataset.reasonKey || 'net.offline_locked');
  band.hidden = false;
  lockWrites(true);
}

// Offline the writing controls are locked and name the banner via aria-describedby. Whether a button
// writes is decided by its action, not its name; autosave fields count too.
const SERVED = 'button, input[type=file], .import-menu > summary, [data-click], [data-change], [data-input]';

/**
 * Handlers that change server state, plus openers of forms that can only save.
 * @internal the offline test checks every registered handler against both lists
 */
export const WRITING_ACTIONS = new Set([
  'acqDelete',
  'acqSave',
  'changeAlertThreshold',
  'alertTyped',
  'cancelJob',
  'runJobKindNow',
  'emptyJobKind',
  'autosaveSet',
  'renameLocation',
  'confirmTakeover',
  'resendConfirmation',
  'clickJobTrigger',
  'createHouseholdInvite',
  'createShare',
  'extendShare',
  'resendShare',
  'revokeShare',
  'deleteBricksetQueueEntry',
  'deleteManualFig',
  'deleteManualFigStop',
  'deleteManualPartStop',
  'delInstr',
  'delSet',
  'delSetStop',
  'delUser',
  'withdrawAnnounced',
  'dismissFormerLink',
  'setupPassword',
  'setupSource',
  'queryBalance',
  'queryAllBalances',
  'editVoucher',
  'saveVoucherCountry',
  'saveRemoveEmpty',
  'deleteVoucher',
  'saveVoucher',
  'importAlertsCsv',
  'importConfig',
  'importFigsCsv',
  'importWantedCsv',
  'importPartsCsv',
  'catalogToWanted',
  'unlockAccount',
  'locationSelected',
  'locationKeydown',
  'createAlert',
  'createLocation',
  'deleteAlert',
  'deleteLocation',
  'manAcqDelete',
  'manAcqSave',
  'manQtyChange',
  'manQtySave',
  'quantityPerAccount',
  'deleteWantedDetail',
  'takeOverWantedDetail',
  'addWantedItem',
  'wantedOwnerSelected',
  'deleteWantedItem',
  'stopDeleteWantedItem',
  'takeOverWantedItem',
  'mQtyDec',
  'mQtyInc',
  'openCapture',
  'openRpw',
  'deleteFromTrashPermanently',
  'emptyTrash',
  'restoreFromTrash',
  'passkeyLogin',
  'addPasskey',
  'deletePasskey',
  'setPasskeyOnly',
  'plFillStock',
  'rejectQrPairing',
  'confirmQrPairing',
  'queueCatalogImages',
  'redeemHouseholdInvite',
  'redownloadInstr',
  'redownloadMissingImages',
  'reimportMissingInstructions',
  'reimportParts',
  'retryBricksetQueueEntry',
  'revokeOtherTokens',
  'revokeSession',
  'revokeToken',
  'saveJobMinutes',
  'saveJobTime',
  'saveManualFigBl',
  'saveRegEnabled',
  'toggleLocationDefault',
  'setLangFromEl',
  'setOwnDesign',
  'saveAlert',
  'saveAppDesign',
  'saveCacheTtl',
  'saveSetLocation',
  'saveStandardState',
  'saveDefaultCurrency',
  'savePartColor',
  'savePartLocation',
  'saveCurrency',
  'saveState',
  'startSetCsvImport',
  'undoSetCsvImport',
  'reimportOpenSetParts',
  'toggleAdmin',
  'toggleActive',
  'triggerCsvSync',
  'unlinkFromParent',
  'unlinkHousehold',
  'uploadInstr',
  'writeWantedXml',
  'disableSecondFactor',
  'confirmSecondFactor',
  'setupSecondFactor',
  'newRecoveryCodes',
  'resetSecondFactor',
]);

// Reading, checking without saving (test source, preview, plaintext) and everything purely local stays free offline.
// setupNext only reports "done" in the last step; before that it only pages.
/** @internal the offline test checks every registered handler against both lists */
export const READING_ACTIONS = new Set([
  'jumpToPartsColor',
  // «Erneut versuchen» of a list's error state (components/view-frame.js frameFailed)
  'loadAlertOverview',
  'loadLocationManagement',
  'loadTrash',
  'loadShares',
  'loadUsers',
  'loadBricksetQueue',
  'chooseView',
  'userMenu',
  'blurOnEnter',
  'closeAcqModal',
  'closeCatModal',
  'closeImageLightbox',
  'closeImportProgress',
  'closeManDetail',
  'closeModal',
  'closePdfViewer',
  'closePwModal',
  'closeSetItemDetail',
  'copyHouseholdInvite',
  'checkSetup',
  'setupLater',
  'setupStatusNew',
  'closeSetupStatus',
  'openLicenses',
  'closeLicenses',
  'setupNext',
  'setupTarget',
  'setupBack',
  'settingsSection',
  'checkSettingsSource',
  'showCompareCode',
  'captureForSet',
  'focusField',
  'filterFigs',
  'toggleFilter',
  'resetFilter',
  'clearPartsFilter',
  'finFilter',
  'finSort',
  'finShowAll',
  'finSearch',
  'toggleSecret',
  'sharePricesState',
  'toggleDeviceDetails',
  'importBarToggle',
  'cancelVoucher',
  'voucherFileSelected',
  'exportVouchers',
  'downloadFailedRows',
  'copyVoucher',
  'openVoucherPdf',
  'toggleVoucherPin',
  'hideProgress',
  'jumpToAccount',
  'openDevices',
  'loadVouchers',
  'loadWanted',
  'loadPasskeys',
  'loadSecondFactor',
  'locationTyped',
  'lightboxBackdrop',
  'loadCatalogSets',
  'loadFinance',
  'loadGallery',
  'loadMinifigs',
  'loadParts',
  'loadPortfolioChart',
  'loadTokens',
  'openWantedDetail',
  'openTab',
  'toTop',
  'openView',
  'importInto',
  'openComparison',
  'onScopeChange',
  'onStorageChange',
  'openAcqModal',
  'openCatModal',
  'quickAddCatalogSet',
  'openImageLightboxFromEl',
  'openLogViewer',
  'openManAcqModal',
  'openManDetail',
  'openModal',
  'openPdfViewerLink',
  'openSetFromItem',
  'openSetItemDetail',
  'pdfZoomIn',
  'pdfZoomOut',
  'pdfZoomReset',
  'requiredLogout',
  'plAddSet',
  'plExportBricklink',
  'plExportPdf',
  'plGenerate',
  'plRemoveSet',
  'plReset',
  'printPdfViewer',
  'openRbHint',
  'enterRbKeyFromAdd',
  'openBricklinkSettings',
  'dismissRbHint',
  'renderFigsAll',
  'renderGallery',
  'closeCapture',
  'closeWantedDetail',
  'closeTakeover',
  'setCatFilter',
  'setChartPeriod',
  'setColorFilter',
  'sortSets',
  'setDark',
  'showPanel',
  'viewFromDialog',
  'stopEvent',
  'toggleBricksetQueue',
  'updateColorDot',
  'checkCurrency',
  'wantedCorrectionColor',
  'wantedCorrectionNumber',
  'wantedCorrectionValue',
  'wantedXmlSelected',
  'rereadWantedXml',
  'closeWantedXml',
  'toggleAlertState',
  'showLastImport',
  'copyRecoveryCodes',
  'saveRecoveryCodes',
  'secondFactorRequiredDone',
  'copySecondFactorKey',
]);

// File choice and import menu always lead to an upload; buttons without data-click (wired by id)
// carry data-writing in the markup. Login needs no lock offline, it shows its own error.
const ALWAYS_WRITING = 'input[type=file], .import-menu > summary, [data-writing]';

const NOT_LOCK = '#login-screen, .toast';

/** Whether a control changes server state: by its action, its file choice or data-writing. The guest of a
 * share (generic/read-only.js) never sees one. @param {Element} k */
export function writes(k) {
  if (k.closest(NOT_LOCK)) return false;
  if (k.matches(ALWAYS_WRITING)) return true;
  return ['data-click', 'data-change', 'data-input'].some(a => WRITING_ACTIONS.has(k.getAttribute(a) || ''));
}

/** @param {Element|Document} root */
function lockWithin(root) {
  const self = root instanceof Element && root.matches(SERVED) ? [root] : [];
  /** @type {HTMLElement[]} */ ([...self, ...root.querySelectorAll(SERVED)]).forEach(k => {
    if ((knowsDisabled(k) && k.disabled) || k.dataset.offlineLocked || !writes(k)) return;
    if (knowsDisabled(k)) k.disabled = true;
    else {
      k.setAttribute('aria-disabled', 'true');
      if (k.tagName === 'SUMMARY') k.parentElement?.removeAttribute('open');
    }
    k.dataset.offlineLocked = '1';
    k.setAttribute('aria-describedby', ((k.getAttribute('aria-describedby') || '') + ' offline-band').trim());
  });
}

/**
 * @param {Element} k
 * @returns {k is HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement}
 */
function knowsDisabled(k) {
  return (
    k instanceof HTMLButtonElement ||
    k instanceof HTMLInputElement ||
    k instanceof HTMLSelectElement ||
    k instanceof HTMLTextAreaElement
  );
}

// <summary> and the tiles' delete cross (<span>) know no disabled: click and keyboard would otherwise still
// trigger them. Intercepted before the event delegation in actions.js.
if (typeof document !== 'undefined')
  document.addEventListener(
    'click',
    e => {
      const t = /** @type {Element} */ (e.target);
      if (t?.closest?.('[data-offline-locked][aria-disabled]')) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );

/** @param {boolean} on */
function lockWrites(on) {
  if (typeof document === 'undefined') return;
  document.documentElement.toggleAttribute('data-offline', on);
  if (on) {
    lockWithin(document);
    if (!connectionState.lockObserver && typeof MutationObserver !== 'undefined') {
      connectionState.lockObserver = new MutationObserver(m => {
        for (const x of m) for (const n of x.addedNodes) if (n.nodeType === 1) lockWithin(/** @type {Element} */ (n));
      });
      connectionState.lockObserver.observe(document.body, { childList: true, subtree: true });
    }
    return;
  }
  connectionState.lockObserver?.disconnect();
  connectionState.lockObserver = null;
  /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-offline-locked]')).forEach(k => {
    if (knowsDisabled(k)) k.disabled = false;
    else k.removeAttribute('aria-disabled');
    delete k.dataset.offlineLocked;
    const rest = (k.getAttribute('aria-describedby') || '').split(/\s+/).filter(x => x && x !== 'offline-band');
    if (rest.length) k.setAttribute('aria-describedby', rest.join(' '));
    else k.removeAttribute('aria-describedby');
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => showConnection(false));
  window.addEventListener('online', () => showConnection(true));
}

/** Without network right now: the banner is up, or the browser itself knows it is offline. */
export function isOffline() {
  return connectionState.offline || (typeof navigator !== 'undefined' && navigator.onLine === false);
}

/** A response arrived: remember the time (for "state of …") and clear the banner. */
export function receiveResponse() {
  connectionState.lastResponse = new Date();
  showConnection(true);
}
