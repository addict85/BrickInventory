import { tText } from '../../i18n.js';
import { asHtml, html } from '../core/escaping.js';
import { viewState } from '../core/view-state.js';
import { applyStyles } from '../core/styles.js';
import { roveGrids } from '../core/roving-grid.js';
import { isGuest } from '../core/share-mode.js';

// Small DOM helpers every view needs, without dependencies beyond escaping and language.

/**
 * A notice for everyone, with the operator's detail folded away for an administrator: a variable name
 * or README chapter helps no one else, and an administrator needs it to fix the cause.
 * @param {string} userText @param {string | null | undefined} adminText
 */
export const operatorNote = (userText, adminText) =>
  adminText
    ? html`${userText}<details class="operator-details"><summary>${tText('common.admin_details')}</summary>${adminText}</details>`
    : html`${userText}`;

// function, not const: other modules call byId() while loading, and a const would still be in the dead zone.
/**
 * Typed as a form element: most calls read .value or .checked; type checking should catch real errors.
 * @param {string} id
 * @returns {Field}
 */
export function byId(id) {
  return /** @type {Field} */ (document.getElementById(id));
}

/**
 * Colour of a status line as a class: the palette stays in CSS (styles.css, .tone-*), and a stale
 * tone from the previous message never lingers next to the new one.
 * @param {HTMLElement} el
 * @param {'ok' | 'error' | 'mut' | ''} tone
 */
export function setTone(el, tone) {
  el.classList.remove('tone-ok', 'tone-error', 'tone-mut');
  if (tone) el.classList.add(`tone-${tone}`);
}

/**
 * The element with this id if it is of the given kind, else null: the check the browser makes anyway,
 * instead of a type claimed in a comment.
 * @template {Element} T
 * @param {string} id @param {{ new (): T, prototype: T }} kind
 * @returns {T | null}
 */
export function elementById(id, kind) {
  const el = document.getElementById(id);
  return el instanceof kind ? el : null;
}

/**
 * As HTMLElement[]: dataset and hidden belong to HTMLElement, not Element.
 * @param {string} sel @param {ParentNode} [root]
 * @returns {HTMLElement[]}
 */
export function queryAll(sel, root = document) {
  return [...root.querySelectorAll(sel)].filter(el => el instanceof HTMLElement);
}

/** querySelector as HTMLElement, see queryAll(). @param {string} sel @param {ParentNode} [root] */
export function queryOne(sel, root = document) {
  const el = root.querySelector(sel);
  return el instanceof HTMLElement ? el : null;
}

/** The open tab (data-tab of the active button in the bar). */
/** Smooth scrolling only without a wish for reduced motion: an explicit 'smooth' overrides the CSS rule. */
export function rollKind() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

export function activeTab() {
  return queryOne('.ntab.active')?.dataset.tab;
}

const PHONE = '(max-width: 640px)';
/** Phone width as in mobile.css: there is no table view there, the rows would be one screen height tall. */
export const phoneWidth = () => !!globalThis.matchMedia?.(PHONE).matches;
/** @param {() => void} fn runs when the window reaches or leaves the phone width */
export function atPhoneSwitch(fn) {
  globalThis.matchMedia?.(PHONE).addEventListener?.('change', fn);
}

/**
 * An icon from the icon family (sprite in index.html) as HTML.
 * @param {string} name
 */
export function ico(name) {
  return html`<svg class="ico" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

/**
 * Marker for a link that opens in a new tab: seen as an icon, heard as text. Without it a screen reader
 * user only notices the new tab after the back button stops working.
 */
export function newTabHint() {
  return html`<span class="new-tab">${ico('extern')}<span class="vh">${tText('common.new_tab')}</span></span>`;
}

/**
 * Periodic queries rest in hidden tabs: each counts against the account's budget (src/http/apiThrottle.ts),
 * even if nobody is looking. `fn` runs immediately or the next time the tab becomes visible.
 * @param {() => unknown} fn
 */
export function ifVisible(fn) {
  if (!document.hidden) {
    fn();
    return;
  }
  document.addEventListener('visibilitychange', function next() {
    if (document.hidden) return;
    document.removeEventListener('visibilitychange', next);
    fn();
  });
}

const domState = viewState(() => ({
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  hitsClock: undefined,
}));

/**
 * The result of a search or a filter for screen readers (WCAG 4.1.3). Debounced, so that not every
 * key press speaks; a character alternates, so that the same text is announced again.
 * @param {string} text
 */
export function reportHits(text) {
  clearTimeout(domState.hitsClock);
  domState.hitsClock = setTimeout(() => {
    const el = byId('match-live');
    if (el) el.textContent = el.textContent === text ? text + '\u00a0' : text;
  }, 700);
}

/** A view change empties the announcement, or the old count would stand on the next page. */
export function clearHits() {
  clearTimeout(domState.hitsClock);
  const el = byId('match-live');
  if (el) el.textContent = '';
}

/**
 * An empty state: icon, one sentence and, if there is one, the next step as a button. Texts come
 * already translated or as keys; escaping happens here.
 * @typedef {{ text?: string, textKey?: string, click: string, arg?: string, ico?: string, kind?: string }} EmptyButton
 * @param {{ ico: string, title?: string, text?: string | import('../core/escaping.js').SafeHtml, titleKey?: string, textKey?: string, button?: EmptyButton, second?: EmptyButton }} o
 */
export function emptyState(o) {
  const one = (/** @type {EmptyButton | undefined} */ b, /** @type {string} */ kind) => {
    // A share's guest cannot add or import: of an empty state's ways out only resetting the filter is his.
    if (!b || (isGuest() && b.click !== 'resetFilter')) return '';
    const text = b.textKey
      ? html`<span data-i18n="${b.textKey}">${tText(b.textKey)}</span>`
      : html`<span>${b.text}</span>`;
    return html`<button type="button" class="btn ${b.kind || kind}" data-click="${b.click}"${b.arg ? html` data-arg="${b.arg}"` : ''}>${ico(b.ico || 'plus')}${text}</button>`;
  };
  // A second way in (say import next to "add") stands beside the first, quieter.
  const button = o.second
    ? html`<div class="empty-actions">${one(o.button, 'btn-primary')}${one(o.second, 'btn-secondary')}</div>`
    : one(o.button, 'btn-primary');
  // With a key, applyLang retranslates the text if the account language is only determined later.
  const k = (/** @type {string | undefined} */ key) => (key ? html` data-i18n="${key}"` : '');
  return html`<div class="empty empty-state"><div class="empty-ico">${ico(o.ico)}</div><h2${k(o.titleKey)}>${o.titleKey ? tText(o.titleKey) : o.title}</h2>${o.text || o.textKey ? html`<p${k(o.textKey)}>${o.textKey ? tText(o.textKey) : o.text}</p>` : ''}${button}</div>`;
}

/**
 * The button "reset filter" for an empty state without hits.
 * @param {string} view
 */
export function resetButton(view) {
  return {
    text: tText('common.reset_filter'),
    click: 'resetFilter',
    arg: view,
    ico: 'close',
    kind: 'btn-secondary',
  };
}

/**
 * Remembers the label instead of setting it anew: hard-coded texts were translated wrongly.
 * @param {HTMLButtonElement | HTMLInputElement} btn
 * @param {string} [running] a label during the work, only where the button reports progress (PDF)
 * @returns {(text?: string) => void} release; with an argument a different final label ("regenerate")
 */
export function buttonBusy(btn, running) {
  const before = btn.textContent;
  // Freeze the width, or a shorter waiting text makes the flex row slide.
  const width = btn.offsetWidth;
  const minBefore = btn.style.minWidth;
  if (width) btn.style.minWidth = width + 'px';
  btn.disabled = true;
  btn.classList.add('occupied');
  btn.setAttribute('aria-busy', 'true');
  if (running !== undefined) btn.textContent = running;
  return text => {
    btn.disabled = false;
    btn.classList.remove('occupied');
    btn.removeAttribute('aria-busy');
    // Only reset what was set, or the release rewrites a label that never went.
    if (text !== undefined) btn.textContent = text;
    else if (running !== undefined) btn.textContent = before;
    // Give back the own default, so a button's own min-width stays.
    btn.style.minWidth = minBefore;
  };
}

/** A file with angle brackets for the BrickLink XML buttons; the brick already means parts and sets. */
export const XML_ICON_SVG = html`<svg class="icon-inline" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M10 12.5 8 14.5l2 2"/><path d="M14 12.5l2 2-2 2"/></svg>`;

/** `currentColor`: the button's CSS decides the color, so one icon fits .delbtn and .btn-danger. */
export const TRASH_ICON_SVG = html`<svg class="icon-block" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>`;

/**
 * The one place that writes markup into the page. It only accepts finished markup (html``, rawHtml() or
 * lists of it), so that type checking rejects a string with data instead of inserting it.
 * @param {Element | null | undefined} el
 * @param {import('../core/escaping.js').Markup} content
 */
export function setHtml(el, content) {
  if (typeof content === 'string' && content !== '') throw new TypeError('setHtml: only html`` or rawHtml()');
  if (!el) return;
  el.innerHTML = asHtml(content);
  // In the same step as the markup: code that measures right afterwards already sees the width.
  applyStyles(/** @type {HTMLElement} */ (el));
  roveGrids(el);
}

/**
 * insertAdjacentHTML with the same rule as setHtml().
 * @param {Element | null | undefined} el
 * @param {InsertPosition} where
 * @param {import('../core/escaping.js').Markup} content
 */
export function insertHtml(el, where, content) {
  if (typeof content === 'string' && content !== '') throw new TypeError('insertHtml: only html`` or rawHtml()');
  if (!el) return;
  el.insertAdjacentHTML(where, asHtml(content));
  const outside = /^(beforebegin|afterend)$/i.test(where);
  const around = /** @type {HTMLElement} */ (outside ? el.parentElement : el);
  applyStyles(around);
  if (around) roveGrids(around);
}
