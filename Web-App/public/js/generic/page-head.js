// One head for every page: the way back, the title with its icon, the subtitle, then the page's own
// controls. A template names the parts in data attributes on `<div class="ph" data-page-head>`; this draws
// the same markup for all, so a page title looks and reads alike everywhere (navigation.js, the header's
// page name and the window title read `.ptitle`).
import { tText } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { isGuest } from '../core/share-mode.js';
import { ico, insertHtml } from './dom.js';

/**
 * @typedef {object} PageHead
 * @property {string} title  key of the title
 * @property {string} [sub]  key of the subtitle
 *   (`data-sub-guest` beside it: what a share's guest reads, where the owner's line says "your")
 * @property {string} [subId]  id of the subtitle, for a view that rewrites it (account-locations.js)
 * @property {string} [tab]  the nav tab whose icon the title copies (navigation.js syncTabTitleIcon)
 * @property {string} [icon]  an icon of its own (a page behind "More" has no tab)
 * @property {'collection' | 'collection-root'} [crumb]  the way back to the collection; '-root' on its own page
 */

/** The markup of one head's title block. @param {PageHead} h */
function pageHead(h) {
  const k = (/** @type {string} */ key) => html`<span data-i18n="${key}">${tText(key)}</span>`;
  const crumb = h.crumb
    ? html`<div class="breadcrumb" role="navigation" aria-label="${tText('common.path')}" data-i18n="common.path" data-i18n-attr="aria-label">${
        h.crumb === 'collection'
          ? html`<a href="#/sammlung" data-i18n="nav.collection">${tText('nav.collection')}</a>`
          : k('nav.collection')
      } <span aria-hidden="true">›</span> <span aria-current="page" data-i18n="${h.title}">${tText(h.title)}</span></div>`
    : '';
  const tab = h.tab ? html` data-tab-title="${h.tab}"` : '';
  const sub = h.sub
    ? html`<p class="ptitle-sub"${h.subId ? html` id="${h.subId}"` : ''} data-i18n="${h.sub}">${tText(h.sub)}</p>`
    : '';
  return html`<div>${crumb}<h1 class="ptitle"${tab}><span class="ptitle-icon">${h.icon ? ico(h.icon) : ''}</span>${k(h.title)}</h1>${sub}</div>`;
}

/** Draws every head under root that a template declared; once each. @param {ParentNode} root */
export function drawPageHeads(root) {
  const heads = /** @type {HTMLElement[]} */ ([
    ...(root instanceof HTMLElement && root.matches('[data-page-head]') ? [root] : []),
    ...root.querySelectorAll('[data-page-head]'),
  ]);
  for (const head of heads) {
    const d = head.dataset;
    if (!d.title) continue;
    insertHtml(head, 'afterbegin', pageHead({ title: d.title, ...optionalHeadParts(d) }));
    head.removeAttribute('data-page-head');
  }
}

/** Only the attributes the markup sets: an empty one would print an empty line. @param {DOMStringMap} d */
function optionalHeadParts(d) {
  return {
    ...(d.sub ? { sub: (isGuest() && d.subGuest) || d.sub } : {}),
    ...(d.subId ? { subId: d.subId } : {}),
    ...(d.tab ? { tab: d.tab } : {}),
    ...(d.icon ? { icon: d.icon } : {}),
    ...(d.crumb === 'collection' || d.crumb === 'collection-root' ? { crumb: d.crumb } : {}),
  };
}

/** A page's title as the reader sees it, without soft hyphens: for whoever names the page elsewhere (the
 * header, the window title, a phone's bar). Empty while the page has not mounted.
 * @param {Element | null | undefined} page the tab or view element */
export function pageTitle(page) {
  return (page?.querySelector('.ptitle')?.textContent ?? '').replace(/\u00AD/g, '').trim();
}
