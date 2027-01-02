// Catalog suggestions by number or name (few know a number by heart), as an ARIA combobox: focus stays
// in the field, arrows move aria-activedescendant, Enter takes, Escape closes.
import { tText } from '../../i18n.js';
import { api } from '../generic/api.js';
import { html } from '../core/escaping.js';
import { setHtml } from '../generic/dom.js';

/** Fewer characters match half the catalog; the request would only cost time. */
const MIN_CHARS = 2;
const LIMIT = 8;
const DELAY_MS = 200;

/** @typedef {{ set_number: string, name: string | null, year: number | null,
 *              image_url?: string | null, image_local?: string | null }} SuggestItem */

/** Says how many were found, and shows it when nothing was: silence looked like a search still running.
 * @param {HTMLElement} list */
function statusLine(list) {
  const el = document.createElement('span');
  el.setAttribute('role', 'status');
  el.className = 'vh';
  list.after(el);
  const say = (/** @type {string} */ text, name = 'vh') => {
    el.className = name;
    el.textContent = text;
  };
  return {
    clear: () => say(''),
    found: (/** @type {number} */ n) => say(tText('gallery.add.suggestions_n', { n })),
    none: (/** @type {boolean} */ emptyCatalog) =>
      say(
        tText(emptyCatalog ? 'gallery.add.suggestions_empty' : 'gallery.add.suggestions_none'),
        'suggest-list suggest-none',
      ),
  };
}

/** Before the first sync nothing can match, and "no set matches" sent people looking for a typo. Asked only after
 * a search without a hit. */
async function catalogIsEmpty() {
  const d = await api('GET', '/v2/catalog/sets?page_size=1');
  return !!d?.success && d.total === 0;
}

/** What is searched: the whole field, or with `several` what follows the last comma.
 * @param {HTMLInputElement} field @param {boolean} several */
function searchedPart(field, several) {
  const from = () => (several ? field.value.lastIndexOf(',') + 1 : 0);
  return {
    term: () => field.value.slice(from()).trim(),
    replace: (/** @type {string} */ value) => {
      const before = field.value.slice(0, from()).trimEnd();
      field.value = (before && `${before} `) + value;
    },
  };
}

/** @param {string} id @param {SuggestItem[]} items */
const options = (id, items) =>
  html`${items.map(
    (it, i) =>
      html`<li id="${id}-${i}" role="option" aria-selected="false" class="suggest-item" data-index="${i}"><span class="suggest-nr">${it.set_number}</span> <span class="suggest-name">${it.name || ''}</span>${it.year ? html` <span class="suggest-year">${it.year}</span>` : ''}</li>`,
  )}`;

/**
 * @param {HTMLInputElement} field
 * @param {HTMLElement} list  an empty <ul> next to the field
 * @param {(setNumber: string, item: SuggestItem) => void} [onPick]
 * @param {(item: SuggestItem) => void} [onFound]  the typed text is a whole set number of the results
 * @param {{ several?: boolean }} [o]  several: the field takes a comma-separated list, only its last part is searched
 */
export function attachSetSuggest(field, list, onPick = () => {}, onFound = () => {}, o = {}) {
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
  list.setAttribute('aria-label', tText('gallery.add.suggestions'));
  list.hidden = true;
  const status = statusLine(list);
  const part = searchedPart(field, !!o.several);

  const close = () => {
    seq++;
    items = [];
    active = -1;
    list.hidden = true;
    list.replaceChildren();
    status.clear();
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
    part.replace(it.set_number);
    close();
    onPick(it.set_number, it);
  };

  const show = () => {
    setHtml(list, options(list.id, items));
    list.hidden = false;
    field.setAttribute('aria-expanded', 'true');
    active = -1;
    status.found(items.length);
  };

  const sayNone = async () => {
    const mine = seq;
    const empty = await catalogIsEmpty();
    if (mine === seq && document.activeElement === field) status.none(empty);
  };

  const search = async () => {
    const q = part.term();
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
    if (items.length) {
      show();
      return;
    }
    close();
    if (d?.success) await sayNone();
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
  /** @param {KeyboardEvent} ev @returns {boolean} whether the key was taken */
  const listKey = ev => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') move(ev.key === 'ArrowDown' ? 1 : -1);
    // Takes the option instead of submitting the form (actions.js skips a prevented Enter).
    else if (ev.key === 'Enter' && active >= 0) pick(active);
    // Only the list closes; dialogs.js leaves an expanded combobox's Escape to this handler.
    else if (ev.key === 'Escape') close();
    else return false;
    return true;
  };
  field.addEventListener('keydown', ev => {
    if (!list.hidden) {
      if (listKey(ev)) ev.preventDefault();
      return;
    }
    if (ev.key === 'ArrowDown' && part.term().length >= MIN_CHARS) {
      ev.preventDefault();
      search();
    }
  });
  field.addEventListener('blur', () => setTimeout(close, 150));
  // mousedown, not click: a click would blur the field first and the list would be gone.
  list.addEventListener('mousedown', ev => {
    const li = ev.target instanceof Element ? ev.target.closest('[data-index]') : null;
    if (!(li instanceof HTMLElement)) return;
    ev.preventDefault();
    pick(Number(li.dataset.index));
  });
  return { close };
}
