// The detail dialog of a wanted entry: catalog facts, price, the owning account (changeable in a
// household), and from here delete or take over.
import { emit } from '../../core/events.js';
import { registerActions } from '../../core/registry.js';
import { locale, t, tText } from '../../../i18n.js';
import { html, joinHtml } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { fullUrl, setDialogImage } from '../../generic/images.js';
import { ico, byId, setHtml } from '../../generic/dom.js';
import { fmtDate } from '../../generic/format.js';
import { toast, showError } from '../../generic/messages.js';
import { detailRow } from '../../components/components.js';
import { alertBlock, loadAlert, setAlertField } from '../../components/price-alert-field.js';
import { priceChartSVG, renderMarketRows } from '../../components/charts.js';
import { chartWidth } from '../../generic/chart-axes.js';
import { householdAccounts } from '../../components/account-locations.js';
import {
  conditionText,
  deleteWantedItem,
  parseKey,
  takeOverWantedItem,
  wantedList,
} from '../../components/wanted-list.js';
import { background, reportTo } from '../../generic/error-capture.js';
import { viewState } from '../../core/view-state.js';
import { isGuest } from '../../core/share-mode.js';
import { mountView } from '../../generic/templates.js';
import wantedDetailTemplate from '../../../../views/wanted/wanted-detail.html';

mountView(wantedDetailTemplate);
/** @typedef {import('../../../../frontend-types/contract').WantedItem} WantedRow */
const wantedDetailState = viewState(() => ({
  /**
   * The item whose detail is open.
   * @type {string | null}
   */
  detail: null,
}));

/**
 * The detail of a wanted item from three existing sources: the loaded row, the catalog detail and the
 * price history. No new endpoint, so the figures match the ones shown elsewhere.
 * @param {string} arg
 */
async function openWantedDetail(arg) {
  const { set_number, condition } = parseKey(arg);
  const w = wantedList.items.find(x => x.set_number === set_number && x.condition === condition);
  if (!w) return;
  wantedDetailState.detail = arg;

  byId('mk-m-tit').textContent = w.name || w.set_number;
  // Without a name, the number is already in the title.
  byId('mk-m-sub').textContent = [w.name ? w.set_number : '', conditionText(w.condition)].filter(Boolean).join(' · ');
  // Full resolution, but also through our own server: fullUrl() sends an absolute CDN address through the
  // image proxy (images.js). The local image takes priority — it's already there.
  const img = w.image_local || w.image_url ? fullUrl(w.image_local || w.image_url) : '/assets/set-placeholder.svg';
  setDialogImage(byId('mk-m-img'), img, img);
  setHtml(byId('mk-m-sparkline-content'), html`<span class="text-mut text-1">${tText('common.loading')}</span>`);
  byId('mk-m-market-rows').replaceChildren();
  setHtml(byId('mk-m-det'), detailRows(w));
  byId('mk-m-bricklink').hidden = true;
  // The price comparison link hangs off the wanted item, not the catalog: a set unknown there still has its own address.
  showLink('mk-m-comparison', w.price_comparison_url);
  document.querySelector('#mk-detail-modal .more-menu')?.removeAttribute('open');
  byId('mk-detail-modal').classList.add('open');
  // From here on, the alert handlers mean THIS dialog.
  if (isGuest()) {
    guestDetail(arg, w);
    return;
  }
  setAlertField('mk-m');
  background(loadAlert(set_number), 'wanted-detail:loadAlert');

  // BrickLink only without a cached price in this condition: each call draws on the daily quota.
  if (w.market_price == null) loadMarketPrices(arg, set_number);

  // Without a name the catalog does not know the set and the request would only 404.
  if (w.name)
    api('GET', `/v2/catalog/sets/${encodeURIComponent(set_number)}`)
      .then(d => {
        if (wantedDetailState.detail !== arg || !d?.success) return;
        fillCatalogInfo(d.set, w);
        showLink('mk-m-bricklink', d.set?.bricklink?.url);
        // With the catalog name the search gets better ("LEGO 75192 Millennium Falcon" instead of just the
        // number) — but only when one really came back.
        showLink('mk-m-comparison', d.set?.price_comparison_url || w.price_comparison_url);
      })
      .catch(reportTo('wanted-detail'))
      // A failed request leaves no shimmer behind: the row then says "unknown" like any missing value.
      .finally(() => {
        if (wantedDetailState.detail === arg)
          for (const el of document.querySelectorAll('#mk-m-det .pending-value')) el.replaceWith(DASH);
      });

  // The hourly price job fills the history; a fresh wanted item starts with one point.
  api('GET', `/v2/sets/${encodeURIComponent(set_number)}/price-history?conditions=all`)
    .then(ph => showHistory(arg, w, ph))
    .catch(reportTo('wanted-detail'));
}

/** The market rows (from the cache only) and the chart of the history.
 * @param {string} arg @param {WantedRow} w
 * @param {{ success?: boolean, networkError?: boolean, current?: unknown, price_service?: string, older_price_service?: 'bricklink' | 'brickowl' } & Partial<Parameters<typeof priceChartSVG>[0]>} ph */
function showHistory(arg, w, ph) {
  if (wantedDetailState.detail !== arg) return;
  if (w.market_price != null && ph?.success)
    renderMarketRows(
      {
        by_condition: toDisplayFormat(
          /** @type {import('../../../../frontend-types/contract').CurrentByCondition} */ (ph.current),
        ),
        price_service: ph.price_service,
        older_price_service: ph.older_price_service,
      },
      'mk-m-market-rows',
    );
  setHtml(
    byId('mk-m-sparkline-content'),
    ph?.success
      ? priceChartSVG(
          /** @type {Parameters<typeof priceChartSVG>[0]} */ (ph),
          'wl' + w.set_number.replace(/[^a-zA-Z0-9]/g, ''),
          chartWidth(byId('mk-m-sparkline-content')),
        )
      : html`<span class="text-mut text-1">${tText(ph?.networkError ? 'chart.offline' : 'detail.no_history')}</span>`,
  );
}

/**
 * A guest reads catalog facts and history in one call, without a BrickLink lookup, alert or owner choice.
 * @param {string} arg @param {WantedRow} w
 */
async function guestDetail(arg, w) {
  const d = await api('GET', `/v2/share/wanted/${encodeURIComponent(w.set_number)}`);
  if (wantedDetailState.detail !== arg) return;
  const c = d.success ? d.catalog : null;
  fillCatalogInfo(c ? { theme_name: c.theme_name, num_parts: c.num_parts, minifigs: c.minifigs } : null, w);
  showLink('mk-m-bricklink', c?.bricklink_url);
  showLink('mk-m-comparison', c?.price_comparison_url || w.price_comparison_url);
  showHistory(arg, w, d);
}

/** Fetches the price (within its TTL) and fills the cache. @param {string} arg @param {string} set_number */
function loadMarketPrices(arg, set_number) {
  api('GET', `/v2/wanted/${encodeURIComponent(set_number)}/prices`)
    .then(pr => {
      if (wantedDetailState.detail !== arg || !pr?.success) return;
      // Same shape as `current` in /price-history — so the same render function works here too.
      renderMarketRows({ by_condition: toDisplayFormat(pr.current) }, 'mk-m-market-rows');
    })
    .catch(reportTo('wanted-detail'));
}

/**
 * A link that leads nowhere is worse than none.
 * @param {string} id
 * @param {string | null | undefined} url
 */
function showLink(id, url) {
  const el = byId(id);
  if (!el) return;
  if (url) {
    el.href = url;
  } else el.removeAttribute('href');
  el.hidden = !url;
}

const DASH = '—';
// A dash reads as "no value"; while the catalog is still coming the row shimmers instead.
const PENDING = html`<span class="pending-value"><span class="skeleton-row skeleton-value" aria-hidden="true"></span><span class="vh">${tText('common.loading')}</span></span>`;
const formatNumber = (/** @type {unknown} */ n) => (n == null ? DASH : Number(n).toLocaleString(locale()));

/**
 * The rows as in the set dialog, without anything that assumes ownership. Built exactly once per open,
 * catalog data is filled in afterwards in place: redrawing would loose an alert's in-progress input.
 */
/** @param {WantedRow} w */
function detailRows(w) {
  // When the catalog doesn't know the set, one row says so instead of four dashes for year, theme, parts, figs.
  /** @type {[string, string | import('../../core/escaping.js').SafeHtml, string | null][]} */
  const catalog = w.name
    ? [
        ['detail.year', w.year != null ? String(w.year) : DASH, null],
        ['detail.theme', PENDING, 'mk-m-theme'],
        ['detail.pieces', formatNumber(w.num_parts), 'mk-m-pieces'],
        ['detail.minifigs', PENDING, 'mk-m-minifigs'],
      ]
    : [['nav.catalog', tText('wanted.unknown'), null]];
  // One account: nothing to choose, and an empty labelled row looked like missing data.
  /** @type {[string, string | import('../../core/escaping.js').SafeHtml, string | null][]} */
  const owner = !isGuest() && householdAccounts().length > 1 ? [['household.for_account', ownerSelect(w), null]] : [];
  /** @type {[string, string | import('../../core/escaping.js').SafeHtml, string | null][]} */
  const fields = [
    ...catalog,
    ['common.condition', conditionText(w.condition), null],
    ...owner,
    ['wanted.since', w.created_at ? html`${ico('calendar')} ${fmtDate(w.created_at)}` : DASH, null],
    // The same block as in the set dialog, not a second one: it's the same entry in price_alerts, under the
    // same key (account, set, condition). Filled in by loadAlert() on open. The owner's, not a guest's.
    ...(isGuest()
      ? []
      : /** @type {[string, string | import('../../core/escaping.js').SafeHtml, string | null][]} */ ([
          ['detail.alert', alertBlock(w.set_number, 'mk-m'), null],
        ])),
  ];
  return joinHtml(fields.map(([k, v, id]) => detailRow(t(k), v, id ? { valueId: id } : {})));
}

/**
 * The owner as a select field: anyone who got it wrong when adding the item had to delete it and lost the
 * alert and the date. Only in a household; detailRows() leaves the row out otherwise.
 */
/** @param {WantedRow} w */
function ownerSelect(w) {
  const accounts = householdAccounts();
  return html`${html`<select id="mk-m-owner" class="alert-field" aria-label="${tText('household.for_account')}"
                  data-change="wantedOwnerSelected" data-arg="${`${w.set_number}|${w.condition}|${w.user_id}`}">`}${accounts.map(k => html`${html`<option value="${k.id}"${k.id === w.user_id ? ' selected' : ''}>`}${html`${k.username}${k.is_self ? html`${' '}${tText('household.me')}` : ''}</option>`}`)}${html`</select>`}`;
}

/** data-arg carries the old owner; the select only knows the target. */
/** @param {string} arg */
async function wantedOwnerSelected(arg) {
  const { set_number, condition, owner_user_id } = parseKey(arg);
  const sel = byId('mk-m-owner');
  const next = parseInt(sel?.value || '', 10);
  if (!Number.isFinite(next) || next === owner_user_id) return;
  const d = await api('PUT', `/v2/wanted/${encodeURIComponent(set_number)}/${encodeURIComponent(condition)}/owner`, {
    owner_user_id,
    new_owner: next,
  });
  if (!d?.success) {
    showError(d);
    return;
  }
  // "was already there" is no move; settings.saved reuses the existing "Saved".
  toast(tText(d.merged ? 'wanted.already' : 'settings.saved'), 'success');
  emit('wantedChanged');
  // The detail is tied to the old key (it carries the owner) — reopen with the new one, otherwise it shows
  // an entry that no longer exists in that form.
  if (d.merged) closeWantedDetail();
  else await openWantedDetail(`${set_number}|${condition}|${next}`);
}

/** textContent: the theme name is foreign text and must never be read as markup. */
/** @param {{ theme_name?: string | null, num_parts?: number | null, minifigs?: number | null } | null | undefined} catalog @param {WantedRow} w */
function fillCatalogInfo(catalog, w) {
  const set = (/** @type {string} */ id, /** @type {string} */ value) => {
    const el = byId(id);
    if (el) el.textContent = value;
  };
  set('mk-m-theme', catalog?.theme_name || DASH);
  set('mk-m-pieces', formatNumber(catalog?.num_parts ?? w.num_parts));
  set('mk-m-minifigs', formatNumber(catalog?.minifigs));
}

function closeWantedDetail() {
  byId('mk-detail-modal').classList.remove('open');
  wantedDetailState.detail = null;
}

/** Deleting and taking over from the detail — the same paths as from the list. */
async function deleteWantedDetail() {
  const arg = wantedDetailState.detail;
  if (!arg) return;
  closeWantedDetail();
  await deleteWantedItem(arg);
}

function takeOverWantedDetail() {
  const arg = wantedDetailState.detail;
  if (!arg) return;
  closeWantedDetail();
  takeOverWantedItem(arg);
}

/**
 * Bring the price response's `current` into the shape renderMarketRows() expects: the same number is
 * called avg_price there. pnl_pct stays empty, because a wanted item has no purchase price.
 */
/** @param {import('../../../../frontend-types/contract').CurrentByCondition | null | undefined} current */
function toDisplayFormat(current) {
  /** @type {Record<string, { market_price: number | null | undefined, pnl_pct: null }>} */
  const out = {};
  for (const c of /** @type {const} */ (['N', 'U'])) {
    const d = current?.[c];
    if (d) out[c] = { market_price: d.avg_price, pnl_pct: null };
  }
  return out;
}

registerActions({ openWantedDetail, closeWantedDetail, deleteWantedDetail, takeOverWantedDetail, wantedOwnerSelected });
