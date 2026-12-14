import { isTrusted, registerActions, resolveAction } from '../core/registry.js';
import { loadAllParts, loadPart, partOfAction, partsPending } from '../core/on-demand.js';
import { watchImages } from './image-events.js';

// A delegated dispatcher for data-click & co. instead of onclick in markup: that way the CSP needs no
// script-src 'unsafe-inline', and an overlooked XSS hole still runs into this line of defense.

/**
 * Runs a registered handler. Views load their part before their controls can be used
 * (view-hooks.js); a name no part has registered yet waits for the parts as a safety net, and its
 * handler then runs after the event, too late to cancel it.
 * @param {string} name @param {HTMLElement} el @param {unknown[]} args
 */
function dispatch(name, el, args) {
  const run = (/** @type {Function | null} */ fn) => {
    if (!fn) {
      console.warn('[actions] unknown handler:', name);
      return;
    }
    try {
      fn.apply(el, args);
    } catch (e) {
      console.error('[actions]', name, e);
    }
  };
  const fn = resolveAction(name);
  const part = fn ? undefined : partOfAction(name);
  if (part)
    loadPart(part).then(
      () => run(resolveAction(name)),
      e => console.warn('[actions] part not loaded:', e),
    );
  else if (!fn && partsPending())
    loadAllParts().then(
      () => run(resolveAction(name)),
      e => console.warn('[actions] part not loaded:', e),
    );
  else run(fn);
}

(() => {
  /** Events caught via delegation on document. No mouseenter/mouseleave: hovering with the mouse is not
   * intent, and injected markup would trigger actions without a click. */
  const DELEGATED = ['click', 'change', 'input', 'blur', 'keydown'];

  /** blur doesn't bubble — needs capture. */
  const NEEDS_CAPTURE = new Set(['blur', 'error', 'load']);

  // Except for click, every event only accepts the handlers the markup actually uses for it;
  // test/security/actions-protection.test.js checks this list against the markup.
  /** @type {Record<string, Set<string>>} */
  const ONLY = {
    change: new Set([
      'acqSave',
      'changeAlertThreshold',
      'autosaveSet',
      'renameLocation',
      'voucherFileSelected',
      'saveVoucherCountry',
      'saveRemoveEmpty',
      'importAlertsCsv',
      'importConfig',
      'importFigsCsv',
      'importWantedCsv',
      'importPartsCsv',
      'loadWanted',
      'locationSelected',
      'manAcqSave',
      'manQtySave',
      'wantedOwnerSelected',
      'onScopeChange',
      'onStorageChange',
      'plFillStock',
      'renderFigsAll',
      'renderGallery',
      'saveJobMinutes',
      'saveJobTime',
      'saveRegEnabled',
      'setCatFilter',
      'setColorFilter',
      'setLangFromEl',
      'setDark',
      'setOwnDesign',
      'saveAlert',
      'saveAppDesign',
      'saveCacheTtl',
      'saveCurrency',
      'saveState',
      'saveSetLocation',
      'sharePricesState',
      'saveStandardState',
      'saveDefaultCurrency',
      'savePartColor',
      'savePartLocation',
      'startSetCsvImport',
      'updateColorDot',
      'uploadInstr',
      'checkCurrency',
      'wantedCorrectionColor',
      'wantedCorrectionNumber',
      'wantedCorrectionValue',
      'wantedXmlSelected',
      'toggleAlertState',
    ]),
    input: new Set(['alertTyped', 'filterFigs', 'finSearch']),
    blur: new Set(['acqSave', 'locationTyped', 'manAcqSave', 'saveManualFigBl']),
    keydown: new Set(['blurOnEnter', 'locationKeydown']),
  };

  // Delete, account, access, admin: only from elements our own code created (isTrusted), never from
  // injected markup.
  const DANGEROUS = new Set([
    'delSet',
    'delSetStop',
    'delInstr',
    'acqDelete',
    'manAcqDelete',
    'deleteManualFig',
    'deleteManualFigStop',
    'deleteManualPartStop',
    'deleteWantedItem',
    'stopDeleteWantedItem',
    'deleteWantedDetail',
    'deleteVoucher',
    'deleteAlert',
    'deleteLocation',
    'deleteFromTrashPermanently',
    'emptyTrash',
    'deleteBricksetQueueEntry',
    'revokeToken',
    'revokeOtherTokens',
    'addPasskey',
    'deletePasskey',
    'confirmQrPairing',
    'rejectQrPairing',
    'setupSecondFactor',
    'newRecoveryCodes',
    'disableSecondFactor',
    'resetSecondFactor',
    'createHouseholdInvite',
    'redeemHouseholdInvite',
    'unlinkHousehold',
    'unlinkFromParent',
    'delUser',
    'unlockAccount',
    'toggleAdmin',
    'toggleActive',
    'openRpw',
    'saveRegEnabled',
    'importConfig',
    'cancelJob',
    'emptyJobKind',
  ]);

  /**
   * @param {string} type
   */
  function attrFor(type) {
    return 'data-' + type;
  }

  /**
   * @param {string} type
   * @param {Event} ev
   */
  function handle(type, ev) {
    const el = /** @type {HTMLElement | null | undefined} */ (
      /** @type {Element | null} */ (ev.target)?.closest?.(`[${attrFor(type)}]`)
    );
    if (!el) return;
    const name = el.getAttribute(attrFor(type));
    if (name === null || (ONLY[type] && !ONLY[type].has(name)) || (DANGEROUS.has(name) && !isTrusted(el))) {
      console.warn('[actions] rejected:', type, name);
      return;
    }

    // Arguments: data-arg, data-arg2, data-arg3 … in that order; data-val="1" appends the field's value.
    /** @type {unknown[]} */
    const args = [];
    // data-self="1": the element as the first argument, for handlers that work on it (triggerCsvSync).
    if (el.dataset.self === '1') args.push(el);
    for (const key of ['data-arg', 'data-arg2', 'data-arg3', 'data-arg4', 'data-arg5', 'data-arg6']) {
      if (!el.hasAttribute(key)) break;
      args.push(el.getAttribute(key));
    }
    if (el.dataset.val === '1') args.push(/** @type {HTMLInputElement} */ (el).value);
    args.push(ev);
    dispatch(name, el, args);
  }

  for (const type of DELEGATED) {
    document.addEventListener(type, ev => handle(type, ev), NEEDS_CAPTURE.has(type));
  }

  // Cards and rows with data-click are not buttons; with tabindex and this block the keyboard operates
  // them like one (Enter, and Space for role=button).
  const NATIVE = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'LABEL', 'SUMMARY']);
  document.addEventListener('keydown', ev => {
    const el = ev.target;
    if (
      !(el instanceof HTMLElement) ||
      NATIVE.has(el.tagName) ||
      !el.hasAttribute?.('data-click') ||
      !el.hasAttribute('tabindex')
    )
      return;
    // The card's corner button (delete cross, catalog plus) is a mouse shortcut (aria-hidden, no button
    // allowed inside the card); the key named in aria-keyshortcuts is its keyboard path.
    const shortcut = ev.key === 'Delete' || ev.key === '+';
    const cross =
      shortcut && el.matches(`[aria-keyshortcuts~="${ev.key}"]`) ? el.querySelector(':scope > .ca > .delbtn') : null;
    // Only disabled when the button itself is missing (offline); without hovering the corner is just empty.
    if (cross && getComputedStyle(cross).display !== 'none') {
      ev.preventDefault();
      // The undo message names the key (js/components/deletion.js): whoever pressed it by accident learns why.
      if (ev.key === 'Delete') document.dispatchEvent(new CustomEvent('bim:delete-key'));
      /** @type {HTMLElement} */
      (cross).click();
      return;
    }
    const space = ev.key === ' ' && el.getAttribute('role') === 'button';
    if (ev.key !== 'Enter' && !space) return;
    ev.preventDefault();
    el.click();
  });

  watchImages();

  // Login and password fields sit in a <form> so password managers save and fill reliably. It's never
  // actually submitted: a real submit would reload the page; instead the button from data-submit runs.
  document.addEventListener('submit', ev => {
    const form = ev.target;
    if (!(form instanceof HTMLFormElement)) return;
    ev.preventDefault();
    const id = form.getAttribute('data-submit');
    if (!id) return;
    const button = /** @type {HTMLButtonElement | null} */ (document.getElementById(id));
    if (button && !button.disabled) button.click();
  });
  // With more than one text field and no submit button, the browser doesn't submit on Enter (hidden
  // fields count too). Then Enter here triggers the button named by `data-submit`.
  document.addEventListener('keydown', ev => {
    if (ev.key !== 'Enter' || ev.isComposing || ev.defaultPrevented) return;
    const field = ev.target;
    if (!(field instanceof HTMLInputElement) || /^(button|submit|reset|checkbox|radio|file|image)$/.test(field.type))
      return;
    const id = field.form?.getAttribute('data-submit');
    if (!id || field.form?.querySelector('[type="submit"]')) return;
    ev.preventDefault();
    const button = /** @type {HTMLButtonElement|null} */ (document.getElementById(id));
    if (button && !button.disabled) button.click();
  });
})();

// Generic helpers for the markup: the dispatcher calls with `this` = the triggering element and the event
// as the last argument. Handlers of a domain register in the module that implements them.

/**
 * @param {Event | undefined} ev
 */
export function stopEvent(ev) {
  ev?.stopPropagation();
}

/**
 * @param {KeyboardEvent | undefined} ev
 * @this {HTMLElement}
 */
export function blurOnEnter(ev) {
  if (ev?.key === 'Enter') this.blur();
}

registerActions({ blurOnEnter, stopEvent });
