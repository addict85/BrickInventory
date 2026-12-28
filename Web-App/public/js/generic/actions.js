import { isTrusted, registerActions, resolveAction } from '../core/registry.js';
import { loadAllParts, loadPart, partOfAction, partsPending } from '../core/on-demand.js';
import { watchImages } from './image-events.js';
import { ACTION_EVENTS } from '../core/action-events.js';

// A delegated dispatcher for data-click & co. instead of onclick in markup: that way the CSP needs no
// script-src 'unsafe-inline', and an overlooked XSS hole still runs into this line of defense.

/**
 * A name no part registered yet waits for the parts as a safety net; it then runs too late to cancel the event.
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

/** blur doesn't bubble — needs capture. */
const NEEDS_CAPTURE = new Set(['blur', 'error', 'load']);

// Except for click, every event only accepts the handlers the markup actually uses for it
// (core/action-events.js; scripts/build-frontend.js checks that list against the markup).
/** @type {Record<string, Set<string>>} */
const ONLY = Object.fromEntries(Object.entries(ACTION_EVENTS).map(([type, names]) => [type, new Set(names)]));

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
  'saveThirdPartyLookup',
  'importConfig',
  'cancelJob',
  'emptyJobKind',
]);

/**
 * Delegated data-<type> actions: finds the element, rejects what the event or the origin does not allow
 * and collects the arguments.
 * @param {string} type
 * @param {Event} ev
 */
function handle(type, ev) {
  const attr = `data-${type}`;
  const el = /** @type {HTMLElement | null | undefined} */ (
    /** @type {Element | null} */ (ev.target)?.closest?.(`[${attr}]`)
  );
  if (!el) return;
  const name = el.getAttribute(attr);
  if (name === null || (ONLY[type] && !ONLY[type].has(name)) || (DANGEROUS.has(name) && !isTrusted(el))) {
    console.warn('[actions] rejected:', type, name);
    return;
  }
  dispatch(name, el, argumentsOf(el, ev));
}

/**
 * data-arg, data-arg2 … in order; data-val="1" appends the value, data-self="1" passes the element first.
 * @param {HTMLElement} el @param {Event} ev @returns {unknown[]}
 */
function argumentsOf(el, ev) {
  /** @type {unknown[]} */
  const args = [];
  if (el.dataset.self === '1') args.push(el);
  for (const key of ['data-arg', 'data-arg2', 'data-arg3', 'data-arg4', 'data-arg5', 'data-arg6']) {
    if (!el.hasAttribute(key)) break;
    args.push(el.getAttribute(key));
  }
  if (el.dataset.val === '1') args.push(/** @type {HTMLInputElement} */ (el).value);
  args.push(ev);
  return args;
}

// Cards and rows with data-click are not buttons; with tabindex the keyboard operates them like one
// (Enter, and Space for role=button).
const NATIVE = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'LABEL', 'SUMMARY']);

/** @param {Event} ev */
function keyboardActivation(ev) {
  if (!(ev instanceof KeyboardEvent)) return;
  const el = ev.target;
  if (
    !(el instanceof HTMLElement) ||
    NATIVE.has(el.tagName) ||
    !el.hasAttribute?.('data-click') ||
    !el.hasAttribute('tabindex')
  )
    return;
  if (cornerShortcut(ev, el)) return;
  const space = ev.key === ' ' && el.getAttribute('role') === 'button';
  if (ev.key !== 'Enter' && !space) return;
  ev.preventDefault();
  el.click();
}

/**
 * The corner button is a mouse shortcut (no button may sit inside the card); aria-keyshortcuts is its key.
 * @param {KeyboardEvent} ev @param {HTMLElement} el @returns {boolean} whether the key went to the corner
 */
function cornerShortcut(ev, el) {
  const shortcut = ev.key === 'Delete' || ev.key === '+';
  const cross =
    shortcut && el.matches(`[aria-keyshortcuts~="${ev.key}"]`) ? el.querySelector(':scope > .ca > .delbtn') : null;
  // Only disabled when the button itself is missing (offline); without hovering the corner is just empty.
  if (!cross || getComputedStyle(cross).display === 'none') return false;
  ev.preventDefault();
  // The undo message names the key (js/components/deletion.js): whoever pressed it by accident learns why.
  if (ev.key === 'Delete') document.dispatchEvent(new CustomEvent('bim:delete-key'));
  /** @type {HTMLElement} */
  (cross).click();
  return true;
}

// Forms exist for password managers and for the browser's own Enter handling: Enter in a field clicks the
// form's submit button natively, and that click runs the action. The form itself never navigates. Only a
// submit without a button (requestSubmit() from code) still presses the one named by `data-submit`.
/** @param {Event} ev */
function stayOnPage(ev) {
  const form = ev.target;
  if (!(form instanceof HTMLFormElement)) return;
  ev.preventDefault();
  if (ev instanceof SubmitEvent && ev.submitter) return;
  const id = form.getAttribute('data-submit');
  const button = id ? document.getElementById(id) : null;
  if (button instanceof HTMLButtonElement && !button.disabled) button.click();
}

/** @param {string} type @returns {(ev: Event) => void} */
const delegated = type => ev => handle(type, ev);

/** Every listener on document, per event type and in the order they run. Delegation covers no
 * mouseenter/mouseleave: hovering is not intent, and injected markup would trigger actions without a click. */
/** @type {Record<string, ((ev: Event) => void)[]>} */
const LISTENERS = {
  click: [delegated('click')],
  change: [delegated('change')],
  input: [delegated('input')],
  blur: [delegated('blur')],
  keydown: [delegated('keydown'), keyboardActivation],
  submit: [stayOnPage],
};

for (const [type, listeners] of Object.entries(LISTENERS))
  for (const listener of listeners) document.addEventListener(type, listener, NEEDS_CAPTURE.has(type));
watchImages();

// Generic helpers for the markup: the dispatcher calls with `this` = the triggering element and the event
// as the last argument. Handlers of a domain register in the module that implements them.

/**
 * @param {Event | undefined} ev
 */
function stopEvent(ev) {
  ev?.stopPropagation();
}

/**
 * @param {KeyboardEvent | undefined} ev
 * @this {HTMLElement}
 */
function blurOnEnter(ev) {
  if (ev?.key === 'Enter') this.blur();
}

registerActions({ blurOnEnter, stopEvent });
