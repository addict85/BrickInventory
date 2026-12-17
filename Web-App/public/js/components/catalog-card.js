// How the catalog draws: a set's card and the empty state (with or without a filter, by role
// and key). The catalog view decides when.
import { tileName, tileOpen } from './components.js';
import { locale, tRaw } from '../../i18n.js';
import { imageTag, placeholderContent, imgUrl, thumbUrl } from '../generic/images.js';
import { emptyState, ico, resetButton } from '../generic/dom.js';
import { loggedInAccount, settingsSnapshot } from '../core/state.js';
import { html } from '../core/escaping.js';

/** Without a filter "empty" means: the catalog has not been reconciled yet. What to do then depends on
 * the role and on whether the Rebrickable key is set. */
/** @param {boolean} filtered */
export function catalogEmptyState(filtered) {
  if (filtered)
    return emptyState({
      ico: 'search',
      title: tRaw('catalog.no_results'),
      text: tRaw('catalog.no_results_hint'),
      button: resetButton('catalog'),
    });
  const title = tRaw('catalog.empty_title');
  if (!loggedInAccount?.isAdmin)
    return emptyState({ ico: 'catalog', title, text: tRaw('catalog.empty_hint_account'), button: undefined });
  if (!String(settingsSnapshot?.rebrickable_api_key || '').trim())
    return emptyState({
      ico: 'catalog',
      title,
      text: tRaw('catalog.empty_without_key'),
      button: { text: tRaw('rb_key.banner_link'), click: 'openRbHint', ico: 'key' },
    });
  return emptyState({
    ico: 'catalog',
    title,
    text: tRaw('catalog.empty_hint'),
    button: { text: tRaw('catalog.to_sync'), click: 'openTab', arg: 'monitor', ico: 'refresh' },
  });
}

/** @param {import('../../../frontend-types/contract').CatalogSetItem} s */
export function catCard(s) {
  // Preview via the server as for sets, parts and figures: smaller than the full CDN resolution, and already
  // downloaded images (image_local) save the way to the CDN entirely.
  const src = s.image_local || s.image_url;
  const img = src
    ? imageTag({ src: imgUrl(thumbUrl(src), 'only'), alt: '', fade: true, ph: 'set', nearView: true })
    : html`<span class="image-ph" aria-hidden="true">${placeholderContent('set')}</span>`;
  const themeShort = s.theme_name ? s.theme_name.split(' › ').pop() : '';
  const ownedBadge = s.owned
    ? html`<span class="ibadge owned-badge">${ico('ok')}${s.owned_quantity > 1 ? tRaw('catalog.owned_badge_n', { n: s.owned_quantity }) : tRaw('catalog.owned_badge')}</span>`
    : '';
  // The theme tone for the design "farbfaecher" (themes/farbfaecher.css reads it as --fan-hue). Always
  // set, not only with the design active: the variable costs nothing, and a query of the active design
  // here would be a second place that has to know it. Without a theme number it stays away — then the
  // stripe shows nothing instead of something wrong.
  const themeId = s.theme_id;
  const hue = themeId != null && Number.isInteger(themeId) ? html` data-fan="${((themeId % 12) + 12) % 12}"` : '';
  const k = tileName();
  const open = tileOpen({
    click: 'openCatModal',
    args: [s.set_number],
    k,
    label: s.name || '—',
    prefix: s.set_number,
    shortcut: '+',
  });
  return html`<div class="sc"${hue} data-sn="${s.set_number}" data-year="${s.year || ''}" data-click="openCatModal" data-arg="${s.set_number}">
    <div class="sci">${img}</div>
    <div class="scb">
      <div class="snum" aria-hidden="true">${s.set_number}</div>
      <div class="sname">${open}</div>
      <div class="smeta"${k.part(0)}>
        <span class="smeta-text"${themeShort ? html` title="${themeShort}"` : ''}>${s.year || '—'}${themeShort ? html`${' · '}${themeShort}` : ''}</span>
        <div class="sbadges">
          ${s.num_parts ? html`<span class="parts-number">${tRaw('catalog.pieces_n', { n: s.num_parts.toLocaleString(locale()) })}</span>` : ''}
          ${ownedBadge}
        </div>
      </div>
    </div>
    <div class="ca"><button type="button" class="delbtn addbtn" tabindex="-1" data-click="quickAddCatalogSet" data-arg="${s.set_number}"
         data-key-hint="${tRaw('catalog.add_key')}" title="${tRaw('catalog.add_to_gallery')}" aria-label="${tRaw('catalog.add_named', { name: s.set_number })}">${ico('plus')}</button></div>
  </div>`;
}
