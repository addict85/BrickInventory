import { isTrusted, registerActions, resolveAction } from './registry.js';
import { imagePlaceholder, imageProvisional, imageLoaded, zoomStatus, PLACEHOLDER_SET } from './images.js';
import { G } from './dom.js';
import { setLang } from './account.js';
import { toast } from './messages.js';
import { tRaw } from '../i18n.js';
import { saveJobSchedule } from './monitor.js';
import { deleteManualFig, deleteManualPart, updateManualFig } from './manual-items.js';
import { hideProgress } from './progress.js';

// A delegated dispatcher for data-click & co. instead of onclick in markup: that way the CSP needs no
// script-src 'unsafe-inline', and an overlooked XSS hole still runs into this line of defense.

(() => {
  /** Events caught via delegation on document. No mouseenter/mouseleave: hovering with the mouse is not
   * intent, and injected markup would trigger actions without a click. */
  const DELEGATED = ['click', 'change', 'input', 'blur', 'keydown'];

  /** blur doesn't bubble — needs capture. */
  const NEEDS_CAPTURE = new Set(['blur', 'error', 'load']);

  // Except for click, every event only accepts the handlers the markup actually uses for it;
  // test/actions-protection.test.js checks this list against the markup.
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
   * Resolve handler names through the registry: module functions don't live on window. resolveAction()
   * still falls back to window internally, for the log viewer, which runs as a classic script in its own
   * popup.
   * @param {string} name
   */
  function resolve(name) {
    return resolveAction(name);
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
    const fn = resolve(name);
    if (!fn) {
      console.warn('[actions] unknown handler:', name);
      return;
    }

    // Arguments: data-arg, data-arg2, data-arg3 … in that order. data-val="1" appends the field's current
    // value — covers the many handlers that used to read this.value.
    const args = [];
    // data-self="1": element as the first argument. Several existing handlers used to expect `this`
    // explicitly (e.g. triggerCsvSync(this)).
    if (el.dataset.self === '1') args.push(el);
    for (const key of ['data-arg', 'data-arg2', 'data-arg3', 'data-arg4', 'data-arg5', 'data-arg6']) {
      if (!el.hasAttribute(key)) break;
      args.push(el.getAttribute(key));
    }
    if (el.dataset.val === '1') args.push(/** @type {HTMLInputElement} */ (el).value);
    args.push(ev);
    try {
      fn.apply(el, args);
    } catch (e) {
      console.error('[actions]', name, e);
    }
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
      /** @type {HTMLElement} */
      (cross).click();
      return;
    }
    const space = ev.key === ' ' && el.getAttribute('role') === 'button';
    if (ev.key !== 'Enter' && !space) return;
    ev.preventDefault();
    el.click();
  });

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

  // ── Images: error and load state ────────────────────────────────────────
  // error and load don't bubble, but can be caught on document in the capture phase. Replaces the twelve
  // onerror and four onload attributes in the tile templates.
  document.addEventListener(
    'error',
    ev => {
      const el = ev.target;
      if (!(el instanceof HTMLImageElement)) return;

      // Retry once before giving up: a single connection error (ETIMEDOUT at the CDN) otherwise left the
      // tile permanently empty even though the image was fine.
      if (!el.dataset.retried && el.src) {
        el.dataset.retried = '1';
        if (/** @type {HTMLImageElement} */ (el).dataset.ph) imageProvisional(el);
        const src = el.src;
        // removeAttribute instead of src='': an empty src points at the PAGE, and the browser would try to
        // load it as an image.
        setTimeout(() => {
          el.removeAttribute('src');
          el.src = src;
        }, 1000);
        return;
      }

      if (el.dataset.onerror === 'keep') {
        // The zoom (#lightbox-img) keeps the address: an empty overlay would look like a broken zoom, so
        // the console names the address.
        console.warn('[img] failed to load:', el.src);
        return;
      }
      const orig = el.dataset.orig;
      if (orig && !el.dataset.origTried && el.getAttribute('src') !== orig) {
        el.dataset.origTried = '1';
        el.src = orig;
        zoomStatus(el);
        return;
      }
      if (el.dataset.fallbackDone) return;
      el.dataset.fallbackDone = '1';
      // Images from templates (imageTag) get their kind's placeholder; the fixed dialog images get the
      // set's, otherwise a broken-image icon would show up.
      if (el.dataset.ph) imagePlaceholder(el);
      else if (el.classList.contains('zoombar')) {
        el.src = PLACEHOLDER_SET;
        zoomStatus(el);
      } else {
        el.removeAttribute('src');
        el.classList.add('loaded');
      }
    },
    true,
  );

  // .loaded on every img[loading=lazy], not just on data-fade: styles.css fades out all lazy images, and
  // without the extra attribute they would otherwise stay invisible despite being loaded.
  /** @param {EventTarget | null} el */
  function markLoaded(el) {
    if (el instanceof HTMLImageElement && el.getAttribute('loading') === 'lazy') {
      el.classList.add('loaded');
    }
    const img = /** @type {HTMLImageElement} */ (el);
    if (img?.tagName === 'IMG' && img.hidden && img.dataset.ph) imageLoaded(img);
  }

  document.addEventListener('load', ev => markLoaded(ev.target), true);

  // Images served from the browser cache are already complete when inserted — their load event has
  // already fired and would never arrive.
  const imgObserver = new MutationObserver(muts => {
    for (const m of muts) {
      for (const node of m.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node instanceof HTMLImageElement) {
          if (node.complete) markLoaded(node);
          continue;
        }
        /** @type {NodeListOf<HTMLImageElement>} */ (node.querySelectorAll('img[loading=lazy]')).forEach(i => {
          if (i.complete) markLoaded(i);
        });
      }
    }
  });

  if (document.body) imgObserver.observe(document.body, { childList: true, subtree: true });
  else
    document.addEventListener('DOMContentLoaded', () =>
      imgObserver.observe(document.body, { childList: true, subtree: true }),
    );
})();

// ── Small helpers for handlers that used to be an expression in the attribute ──
// The dispatcher calls with `this` = the triggering element and the event as the last argument.

function closePwModal() {
  G('pw-modal')?.classList.remove('open');
}

function closeImportProgress() {
  hideProgress();
  const b = G('btn-close-import');
  if (b) b.style.display = 'none';
}

/** @this {HTMLSelectElement} */
function setLangFromEl() {
  setLang(this.value);
}
/** Appearance per device — the logic lives in theme-boot.js. @this {HTMLSelectElement} */
function setDark() {
  window.__bimDark?.(this.value);
}

// ── Wrappers for handlers that used to be an expression in the attribute ────
// All get `this` = the triggering element and the event as the last argument (see the dispatcher above).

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

export function clickJobTrigger() {
  document.getElementById('btn-job-trigger')?.click();
}

/**
 * @param {string} k
 * @this {HTMLInputElement}
 */
export function saveJobTime(k) {
  const m = /^\s*(\d{1,2})\s*[:.]?\s*(\d{2})\s*$/.exec(this.value);
  const valid = !!m && +m[1] < 24 && +m[2] < 60;
  this.setAttribute('aria-invalid', String(!valid));
  if (!valid) {
    toast(tRaw('monitor.sched.invalid'), 'error');
    return;
  }
  this.value = m[1].padStart(2, '0') + ':' + m[2];
  saveJobSchedule(k, { time: this.value }, this);
}

/**
 * @param {string} k
 * @this {HTMLInputElement}
 */
export function saveJobMinutes(k) {
  saveJobSchedule(k, { minutes: Number(this.value) }, this);
}

// owner: the card's owner. Without it the server would write into the caller's row instead of the one
// shown — see openManDetail.
/**
 * @param {string} id
 * @param {string} owner
 * @this {HTMLInputElement}
 */
export function saveManualFigBl(id, owner) {
  updateManualFig(id, { bl_fig_number: this.value.trim() || null }, owner);
}

/**
 * Deletion from a tile, with stopPropagation: the tile itself has a data-click, and without stopping it
 * the trash would also open the dialog behind the delete confirmation.
 * @param {string} n
 * @param {string} owner
 * @param {Event | undefined} ev
 */
export function deleteManualFigStop(n, owner, ev) {
  ev?.stopPropagation();
  deleteManualFig(n, owner);
}

/**
 * @param {string} partNumber
 * @param {string} colorId Arrives as a string from data-arg2
 * @param {Event} ev
 * @param {string} owner
 */
export function deleteManualPartStop(partNumber, colorId, owner, ev) {
  ev?.stopPropagation();
  deleteManualPart(partNumber, parseInt(colorId, 10) || 0, owner);
}

// ── Register handlers with the dispatcher (see js/registry.js) ──────────────
// Names below are registry-exposed (data-click/data-change in index.html) — kept unchanged.
registerActions({
  blurOnEnter,
  clickJobTrigger,
  closeImportProgress,
  closePwModal,
  deleteManualFigStop,
  deleteManualPartStop,
  saveJobMinutes,
  saveJobTime,
  saveManualFigBl,
  setLangFromEl,
  setDark,
  stopEvent,
});
