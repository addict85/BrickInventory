// Suggestions from the catalog under the set-number field of the add dialog, by number or name.
// Follows the ARIA combobox pattern (list autocomplete): focus stays in the field, arrow keys move
// the active option (aria-activedescendant), Enter takes it, Escape closes the list. Few people
// know a set's number by heart; the name is what they remember.
import { tRaw } from '../../i18n.js';
import { api } from '../generic/api.js';
import { html } from '../core/escaping.js';
import { setHtml } from '../generic/dom.js';

/** Fewer characters match half the catalog; the request would only cost time. */
const MIN_CHARS = 2;
const LIMIT = 8;
const DELAY_MS = 200;

/** @typedef {{ set_number: string, name: string | null, year: number | null,
 *              image_url?: string | null, image_local?: string | null }} SuggestItem */

/**
 * @param {HTMLInputElement} field
 * @param {HTMLElement} list  an empty <ul> next to the field
 * @param {(setNumber: string, item: SuggestItem) => void} [onPick]
 * @param {(item: SuggestItem) => void} [onFound]  the typed text is a whole set number of the results
 */
export function attachSetSuggest(field, list, onPick = () => {}, onFound = () => {}) {
  /** @type {SuggestItem[]} */
  let items = [];
  let active = -1;
  let seq = 0;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;

  field.setAttribute('role', 'combobox');
  field.setAttribute('aria-autocomplete', 'list');
  field.setAttribute('aria-controls', list.id);
  field.setAttribute('aria-expanded', 'false');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', tRaw('gallery.add.suggestions'));
  list.hidden = true;

  const close = () => {
    seq++;
    items = [];
    active = -1;
    list.hidden = true;
    list.replaceChildren();
    field.setAttribute('aria-expanded', 'false');
    field.removeAttribute('aria-activedescendant');
  };

  const mark = (/** @type {number} */ i) => {
    active = i;
    for (const [n, li] of [...list.children].entries()) li.setAttribute('aria-selected', String(n === i));
    if (i < 0) field.removeAttribute('aria-activedescendant');
    else {
      field.setAttribute('aria-activedescendant', `${list.id}-${i}`);
      list.children[i]?.scrollIntoView({ block: 'nearest' });
    }
  };

  const pick = (/** @type {number} */ i) => {
    const it = items[i];
    if (!it) return;
    field.value = it.set_number;
    close();
    onPick(it.set_number, it);
  };

  const show = () => {
    if (!items.length) {
      close();
      return;
    }
    setHtml(
      list,
      html`${items.map(
        (it, i) =>
          html`<li id="${list.id}-${i}" role="option" aria-selected="false" class="suggest-item" data-index="${i}"><span class="suggest-nr">${it.set_number}</span> <span class="suggest-name">${it.name || ''}</span>${it.year ? html` <span class="suggest-year">${it.year}</span>` : ''}</li>`,
      )}`,
    );
    list.hidden = false;
    field.setAttribute('aria-expanded', 'true');
    active = -1;
  };

  const search = async () => {
    const q = field.value.trim();
    if (q.length < MIN_CHARS) {
      close();
      return;
    }
    const mine = ++seq;
    const d = await api('GET', `/v2/catalog/sets?q=${encodeURIComponent(q)}&page_size=${LIMIT}`);
    // An answer to an older query must not replace a newer one, nor reopen a closed list.
    if (mine !== seq || document.activeElement !== field) return;
    items = d?.success ? (d.sets || []).slice(0, LIMIT) : [];
    const typed = q.toLowerCase();
    const exact = items.find(it => [typed, typed + '-1'].includes(it.set_number.toLowerCase()));
    if (exact) onFound(exact);
    show();
  };

  field.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(search, DELAY_MS);
  });
  /** -1 is the field itself: past either end the focus returns to the typed text. @param {number} step */
  const move = step => {
    const next = active + step;
    mark(next >= items.length ? -1 : next < -1 ? items.length - 1 : next);
  };
  field.addEventListener('keydown', ev => {
    if (list.hidden) {
      if (ev.key === 'ArrowDown' && field.value.trim().length >= MIN_CHARS) {
        ev.preventDefault();
        search();
      }
      return;
    }
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      move(ev.key === 'ArrowDown' ? 1 : -1);
    } else if (ev.key === 'Enter' && active >= 0) {
      // Takes the option instead of submitting the form (actions.js skips a prevented Enter).
      ev.preventDefault();
      pick(active);
    } else if (ev.key === 'Escape') {
      // Only the list closes; dialogs.js leaves an expanded combobox's Escape to this handler.
      ev.preventDefault();
      close();
    }
  });
  field.addEventListener('blur', () => setTimeout(close, 150));
  // mousedown, not click: a click would blur the field first and the list would be gone.
  list.addEventListener('mousedown', ev => {
    const li = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (ev.target).closest('[data-index]'));
    if (!li) return;
    ev.preventDefault();
    pick(Number(li.dataset.index));
  });
  return { close };
}
