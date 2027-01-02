// One pager for every list that loads as it is scrolled (sets, parts, minifigures, wanted list): where the next
// page starts, when the list is complete, and what stands below it when a page fails. A failed page ends
// nothing: the entries stay, the place below says so and offers the same page again.
import { tText } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { isGuest } from '../core/share-mode.js';
import { viewState } from '../core/view-state.js';
import { buttonBusy, byId, ico, setHtml } from '../generic/dom.js';
import { clearerReason } from './components.js';
import { LEAD_PX, watchListEnd } from './list-end.js';
import { frameLoading } from './view-frame.js';

/**
 * @template {{ success?: boolean, total?: number, next_cursor?: string | null }} D
 * @typedef {object} PagerSpec
 * @property {string} view the tab (`#tab-<view>`): a hidden one loads nothing
 * @property {string} list id of the element that holds the entries
 * @property {string} end id of the element below the list
 * @property {number} size entries per page
 * @property {ReturnType<typeof import('../core/load-guard.js').loadGuard>} guard the list's own; a rebuild discards late pages
 * @property {(page: URLSearchParams, signal: AbortSignal) => Promise<D>} request fetches one page: `page` names it, the
 *   filters are the view's
 * @property {(answer: D) => unknown[]} entries
 * @property {(answer: D) => void} arrived draws a further page
 * @property {() => boolean} [hold] true while the list below must not grow (still being drawn)
 * @property {() => boolean} [byCursor] false for an order the server only pages by number; a share's guest always is
 * @property {(total: number) => import('../core/escaping.js').SafeHtml | null} [complete] what stands below the whole list
 * @property {boolean} [spinner] a loading hint below the list while a page follows
 */

/** @param {Element | null} list @returns {Element[]} what the keyboard reaches among the entries */
const targets = list => [...(list?.querySelectorAll(':is(button, a[href], [tabindex]):not([disabled])') ?? [])];

/**
 * The failure below the entries, with the same page to ask for again. The button leaves with its message, so
 * the focus goes on to what follows the entries read so far. Once the connection is back, generic/connection.js
 * asks for it as well.
 * @param {HTMLElement} end @param {Element | null} list holds the entries, also the ones to come
 * @param {unknown} failure @param {() => Promise<boolean>} retry
 */
export function offerRetry(end, list, failure, retry) {
  const { reason } = clearerReason(/** @type {Parameters<typeof clearerReason>[0]} */ (failure));
  setHtml(
    end,
    html`<div class="more-failed" role="alert"><p><strong>${tText('list.more_failed')}</strong> ${reason}</p>
      <button type="button" class="btn btn-secondary btn-sm">${ico('refresh')}<span>${tText('list.again')}</span></button></div>`,
  );
  const again = end.querySelector('button');
  if (!again) return;
  /** @param {boolean} moveFocus false for whoever does something else while the page loads by itself */
  const ask = async moveFocus => {
    buttonBusy(again);
    const last = targets(list).at(-1);
    const loaded = await retry();
    if (!moveFocus) return;
    if (!loaded) {
      end.querySelector('button')?.focus();
      return;
    }
    requestAnimationFrame(() => {
      const all = targets(list);
      const next = all[last ? all.indexOf(last) + 1 : 0] ?? all.at(-1);
      if (next instanceof HTMLElement) next.focus({ preventScroll: true });
    });
  };
  again.addEventListener('click', () => ask(true));
  end.querySelector('.more-failed')?.addEventListener('backonline', () => ask(document.activeElement === again));
}

/** @template {{ success?: boolean, total?: number, next_cursor?: string | null }} D @param {PagerSpec<D>} o */
export function listPager(o) {
  const st = viewState(() => ({
    /** The next page's cursor: '' before the first; null after the last, and where pages are numbered.
     * @type {string | null} */
    cursor: /** @type {string | null} */ (''),
    numbered: false,
    /** Pages loaded, in units of `size`. */
    page: 0,
    /** Entries loaded. */
    shown: 0,
    /** The whole list according to the server. */
    total: 0,
    loading: false,
    failed: false,
    done: false,
  }));

  /** A new list: nothing loads until its first page is there (took). */
  function reset() {
    if (st.failed) byId(o.end)?.replaceChildren();
    const numbered = isGuest() || (o.byCursor ? !o.byCursor() : false);
    Object.assign(st, { cursor: numbered ? null : '', numbered, page: 0, shown: 0, total: 0 });
    Object.assign(st, { loading: false, failed: false, done: false });
  }

  /** What names the next page. @param {number} [size] */
  function nextPage(size = o.size) {
    const p = new URLSearchParams();
    if (st.numbered) p.set('page', String(st.page + 1));
    else p.set('cursor', st.cursor ?? '');
    p.set('page_size', String(size));
    return p;
  }

  /** Counts an answer in. @param {D} d */
  function took(d) {
    const found = o.entries(d).length;
    st.page += Math.max(1, Math.ceil(found / o.size));
    st.shown += found;
    st.total = d.total ?? Math.max(st.total, st.shown);
    if (st.numbered) st.done = !found || (d.total === undefined ? found < o.size : st.shown >= st.total);
    else {
      st.cursor = d.next_cursor ?? null;
      st.done = st.cursor === null;
    }
    drawEnd();
    follow();
  }

  /** The next page; false when it failed. @param {number} [size] */
  async function more(size) {
    if (st.loading || st.done || !st.page) return true;
    st.loading = true;
    const d = await o.guard.whenCurrent(o.request(nextPage(size), o.guard.signal()));
    // A newer list owns the state by now.
    if (d === undefined) return true;
    st.loading = false;
    st.failed = !d || d.success === false;
    if (st.failed) {
      drawEnd(d);
      return false;
    }
    took(d);
    o.arrived(d);
    return true;
  }

  const shown = () => !!byId(`tab-${o.view}`)?.classList.contains('active');
  /** A failed page waits for its button, or a server in trouble would get a request per scroll. */
  const near = () => {
    if (shown() && !st.failed && !o.hold?.()) more();
  };

  /** The observer reports only changes: an end that is still near after a page would wait for ever. */
  function follow() {
    if (st.done) return;
    requestAnimationFrame(() => {
      const end = byId(o.end);
      if (end && end.getBoundingClientRect().top < window.innerHeight + LEAD_PX) near();
    });
  }

  /** @param {D} [failure] the answer of the page that failed */
  function drawEnd(failure) {
    const end = byId(o.end);
    if (!end) return;
    if (st.failed) {
      offerRetry(end, byId(o.list), failure, () => more());
    } else if (st.done) setHtml(end, o.complete?.(st.total) ?? html``);
    else if (o.spinner) frameLoading(end, { class: 'pad-1' });
    else end.replaceChildren();
  }

  /** Once the page is mounted: from now on the list follows the scrolling. */
  const watch = () => watchListEnd(byId(o.end), near);

  return { state: st, reset, nextPage, took, more, next: near, follow, watch };
}
