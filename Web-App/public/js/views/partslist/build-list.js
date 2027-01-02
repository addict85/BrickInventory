import { attachSetSuggest } from '../../components/set-suggest.js';
import { registerActions } from '../../core/registry.js';
import { locale, tText } from '../../../i18n.js';
import { colorName } from '../../core/foreign-words.js';
import { escHex, html } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { imageTag, placeholderContent, imgUrl, thumbUrl } from '../../generic/images.js';
import { ico, byId, buttonBusy, setHtml, elementById } from '../../generic/dom.js';
import { fieldError, isSetNumber } from '../../generic/form.js';
import { showError } from '../../generic/messages.js';
import { subscribe } from '../../core/events.js';
import { loggedInAccount } from '../../core/state.js';
import { buildList, partKey } from '../../components/build-list-state.js';
import { reportTo } from '../../generic/error-capture.js';
import { viewState } from '../../core/view-state.js';
import { mountView } from '../../generic/templates.js';
import partslistTemplate from '../../../../views/partslist/partslist.html';
import { frameEmpty, frameFailed } from '../../components/view-frame.js';
import { plAddSetFigs, plAddSetParts, plColorMap, plSummary } from './build-list-parts.js';

mountView(partslistTemplate);

/** @typedef {import('../../components/build-list-state.js').PlSet} PlSet */
/** @typedef {import('../../components/build-list-state.js').PlPart} PlPart */
/** @typedef {import('../../components/build-list-state.js').MissingPart} MissingPart */
const buildListView = viewState(() => ({
  // The build list (Bauliste): sets in, parts list out, compared with the own stock. Its state is
  // in build-list-state.js, the PDF and BrickLink exports in build-list-export.js.
  /** Counts the runs of plGenerate: a fast second addition overtakes the first, and only the last one
   * draws. */
  plRun: 0,
}));

/** Adding recomputes the list right away: a second step "create" was regularly forgotten. */
async function plAddSet() {
  const raw = byId('pl-setnr').value.trim();
  if (!raw) {
    fieldError('pl-setnr', tText('common.enter_set_number'));
    return;
  }
  // Support comma-separated input
  const nrs = raw
    .split(',')
    .map(s => s.trim().replace(/\s/g, ''))
    .filter(Boolean);
  const wrong = nrs.filter(nr => !isSetNumber(nr));
  if (wrong.length) {
    fieldError('pl-setnr', tText('gallery.add.number_invalid', { num: wrong.join(', ') }));
    return;
  }
  fieldError('pl-setnr', '');
  const names = nrs.map(nr => {
    const normalized = nr.includes('-') ? nr : nr + '-1';
    const entry = { set_number: normalized, name: normalized, unknown: false };
    buildList.sets.push(entry);
    // Name from the catalog; if it does not know the number, the chip says so instead of silently counting it as a set without parts
    // along.
    return api('GET', `/v2/sets/info/${normalized}`)
      .then(d => {
        if (!d.success) return;
        if (d.name && d.name !== normalized) entry.name = d.name;
        entry.unknown = d.in_catalog === false;
        plRenderSets();
      })
      .catch(reportTo('init'));
  });
  byId('pl-setnr').value = '';
  byId('pl-setnr').focus();
  plRenderSets();
  await Promise.all(names);
  await plGenerate();
}

attachSetSuggest(byId('pl-setnr'), byId('pl-setnr-list'), undefined, undefined, { several: true });
// Enter on a marked suggestion only takes it over (set-suggest.js).
byId('pl-setnr').addEventListener('keydown', e => e.key === 'Enter' && !e.defaultPrevented && plAddSet());

export function plRenderSets() {
  const c = byId('pl-sets');
  if (!c) return;
  // Resetting only has something to do once there are sets or a finished list.
  byId('btn-pl-reset').disabled = !buildList.sets.length && !buildList.parts;
  // Without a set there is nothing to recompute; what to do is said once by the empty state.
  byId('btn-pl-gen').hidden = !buildList.sets.length;
  if (!buildList.sets.length) {
    frameEmpty(c, { ico: 'list', titleKey: 'pl.no_sets', textKey: 'pl.empty_like' });
    return;
  }
  setHtml(
    c,
    buildList.sets.map(
      (s, i) => html`
    <div class="pl-chip${s.unknown ? ' unknown' : ''}">
      <span class="pl-chip-nr">${s.set_number}</span>
      <span class="pl-chip-name">${s.unknown ? html`${'— '}${tText('pl.not_in_catalog')}` : s.name !== s.set_number ? html`${'— '}${s.name}` : ''}</span>
      <button type="button" class="pl-chip-remove" data-click="plRemoveSet" data-arg="${i}" aria-label="${tText('pl.remove', { set: s.set_number })}">${ico('close')}</button>
    </div>`,
    ),
  );
}
// The first render runs on 'appStart'; in the module body i18n.js was not initialized yet and t() threw.

/**
 * @param {number} i
 */
function plRemoveSet(i) {
  buildList.sets.splice(i, 1);
  buildList.parts = null;
  byId('pl-result').replaceChildren();
  byId('pl-status').textContent = '';
  plExportStatus();
  plRenderSets();
  if (buildList.sets.length) plGenerate();
}

export async function plGenerate() {
  // A typed number not yet added counts too: "create" should not fail because of a forgotten click.
  if (byId('pl-setnr')?.value.trim()) {
    // plAddSet computes by itself; if the number is still in the field afterwards, it was invalid (said at the field).
    await plAddSet();
    return;
  }
  if (!buildList.sets.length) {
    fieldError('pl-setnr', tText('pl.first_set'));
    return;
  }
  const run = ++buildListView.plRun;
  byId('pl-status').textContent = tText('pl.loading_lists');
  byId('btn-pl-gen').disabled = true;
  byId('pl-result').replaceChildren();
  buildList.parts = null;
  plExportStatus();

  /** @type {Record<string, PlPart>} key "part number|color" or "fig:number" */
  const combined = {};
  let errors = 0;
  /** @type {import('./build-list-parts.js').PlFailure | null} */
  let failure = null;
  let figsRead = true;
  const rbToBlColor = await plColorMap();
  buildList.rbToBl = rbToBlColor;

  const known = buildList.sets.filter(s => !s.unknown),
    unknown = buildList.sets.filter(s => s.unknown);
  for (const s of known) {
    byId('pl-status').textContent = tText('pl.loading_set', { set: s.set_number });
    // Use user-independent CSV endpoints (work for all users regardless of import history)
    try {
      const failed = await plAddSetParts(combined, s.set_number, rbToBlColor);
      if (failed) errors++;
      failure ??= failed;
    } catch (e) {
      console.error('plGenerate parts error for', s.set_number, e);
      errors++;
      failure ??= 'error';
    }
    try {
      if (!(await plAddSetFigs(combined, s.set_number))) figsRead = false;
    } catch (e) {
      figsRead = false;
      console.error('plGenerate figs error for', s.set_number, e);
    }
  }

  if (run !== buildListView.plRun) return;
  buildList.parts = Object.values(combined);
  buildList.complete = !errors && figsRead && !unknown.length;
  byId('pl-status').textContent = plSummary(errors, known, unknown);
  byId('btn-pl-gen').disabled = false;
  plRenderTable(failure);
  plExportStatus();
}

/** Writes the owned quantity into every field and counts what is still missing.
 * @param {HTMLInputElement[]} fields @param {Record<string, { loose?: number, total?: number }> | undefined} holding
 * @param {boolean} onlyLose */
function plApplyHoldings(fields, holding, onlyLose) {
  let hit = 0,
    missing = 0,
    missingKinds = 0;
  for (const el of fields) {
    const [num, color] = String(el.dataset.key || '').split('__');
    const entry = holding?.[`${num}|${parseInt(color, 10) || 0}`];
    const have = (entry ? (onlyLose ? entry.loose : entry.total) : 0) ?? 0;
    el.value = String(have);
    if (have > 0) hit++;
    const needs = parseInt(el.dataset.need ?? '', 10) || 0;
    if (have < needs) {
      missing += needs - have;
      missingKinds++;
    }
  }

  return { hit, missing, missingKinds };
}

/**
 * "Can I build this?" fills the existing column "available" from the inventory instead of a second view:
 * two tables would be two places where the calculation drifts apart. The number overwrites manual inputs.
 */
export async function plFillStock() {
  const fields = [...document.querySelectorAll('.pl-have-input')].filter(e => e instanceof HTMLInputElement);
  if (!fields.length) return;
  const onlyLose = !!byId('pl-stock-lose')?.checked;

  // `data-key` is `<rbPartNum>__<rbColorId>` like the own parts table; the BrickLink number is for the export.
  const parts = fields
    .map(el => {
      const [num, color] = String(el.dataset.key || '').split('__');
      return { part_number: num, color_id: parseInt(color, 10) || 0 };
    })
    .filter(t => t.part_number);

  const b = byId('btn-pl-stock');
  const free = buttonBusy(b);
  // The scope comes from this view; `own` and `all` are the server's names (scopeIds).
  const withSubs = !!byId('pl-stock-subs')?.checked;
  const d = await api('POST', `/v2/parts/owned${withSubs ? '' : '?accounts=own'}`, { parts: parts });
  free();
  if (!d?.success) {
    showError(d);
    return;
  }

  const { hit, missing, missingKinds } = plApplyHoldings(fields, d.holding, onlyLose);

  const status = byId('pl-status');
  if (!status) return;
  if (!hit) status.textContent = tText('pl.owned_none');
  else if (!missingKinds) status.textContent = tText('pl.owned_complete');
  else
    status.textContent =
      tText('pl.owned_filled', { n: hit, m: fields.length }) +
      ' ' +
      tText('pl.owned_missing', { n: missing, m: missingKinds });
}

/** Export and inventory only once the list has parts: an empty file helps nobody.
 * On the phone collapsed the first time, so that the result comes first. */
export function plExportStatus() {
  const box = byId('pl-export'),
    options = elementById('pl-options', HTMLDetailsElement);
  if (!box) return;
  const empty = !buildList.parts?.length;
  box.hidden = empty;
  if (options) {
    options.hidden = empty;
    if (!empty && !options.dataset.decided) {
      options.dataset.decided = '1';
      options.open = !window.matchMedia?.('(max-width: 640px)').matches;
    }
  }
  for (const id of ['btn-pl-pdf', 'btn-pl-bl', 'pl-bl-condition']) byId(id).disabled = empty;
}

/** One row of the parts list. @param {PlPart} p */
function plPartRow(p) {
  // Build image source: prefer local cached file, then stored URL, then Rebrickable CDN
  const imgSrc = p.image_url || '';
  const img = imgSrc
    ? imageTag({ src: imgUrl(thumbUrl(imgSrc) || imgSrc, true), alt: '', class: 'image-44', ph: 'part' })
    : html`<span class="image-ph image-44" aria-hidden="true">${placeholderContent('part')}</span>`;
  // No fallback to the Rebrickable color number: that would yield a valid file with the wrong color.
  // Empty means unknown; plExportBricklink leaves such items out and names them.
  const blColorId = p.bl_color_id ?? buildList.rbToBl[p.color_id] ?? '';
  return html`<div class="pl-row">${img}<span class="pl-col-number pl-number" title="Rebrickable: ${p.part_number}">${p.bl_part_number || p.part_number}</span><span class="grow fs-3">${p.part_name}</span><span class="pl-col-total">×${p.quantity.toLocaleString(locale())}</span><span class="pl-col"><input inputmode="numeric" type="number" min="0" value="${buildList.presentOf?.(p) ?? 0}" data-key="${partKey(p)}" data-need="${p.quantity}" data-part="${p.bl_part_number || p.part_number}" data-color="${blColorId}" data-rb-color="${p.color_id || 0}" data-color-name="${p.color_name || ''}" data-type="${(p.bl_part_number || p.part_number || 'P').startsWith('fig-') ? 'M' : 'P'}" class="pl-have-input pl-qty-field"${buildList.autosave ? html` data-change="plShortfall"` : ''} aria-label="${tText('pl.col_have')}: ${p.bl_part_number || p.part_number} ${p.color_name || ''}" /></span></div>`;
}

/** An empty result names its cause and its remedy: a list without parts looks the same whether the set is
 * unknown to the catalog, the connection is gone or the server has no key to ask with.
 * @param {import('./build-list-parts.js').PlFailure | null} failure */
function plRenderEmpty(failure) {
  const target = byId('pl-result');
  if (failure === 'offline') {
    // The list's usual error state: it loads by itself once the connection is back.
    frameFailed(
      target,
      { success: false, networkError: true },
      { again: 'plGenerate', title: tText('pl.empty_error_title') },
    );
    return;
  }
  const again = { textKey: 'list.again', click: 'plGenerate', ico: 'refresh', kind: 'btn-secondary' };
  if (failure === 'key') {
    const admin = !!loggedInAccount?.isAdmin;
    frameEmpty(target, {
      ico: 'key',
      titleKey: 'pl.empty_error_title',
      textKey: admin ? 'pl.empty_key_text_admin' : 'pl.empty_key_text',
      ...(admin ? { button: { textKey: 'rb_key.banner_link', click: 'openRbHint', ico: 'key' } } : {}),
    });
    return;
  }
  frameEmpty(target, {
    ico: 'warning',
    titleKey: failure ? 'pl.empty_error_title' : 'pl.empty_title',
    textKey: failure ? 'pl.empty_error_text' : 'pl.empty_text',
    button: again,
  });
}

/** @param {import('./build-list-parts.js').PlFailure | null} [failure] the first set's that could not be read */
export function plRenderTable(failure = null) {
  if (!buildList.parts?.length) {
    plRenderEmpty(failure);
    return;
  }

  // Group by color
  /** @type {Record<string, { color_name: string, color_hex: string | null, parts: PlPart[] }>} */
  const byColor = {};
  for (const p of buildList.parts) {
    const k = p.color_name;
    if (!byColor[k]) byColor[k] = { color_name: p.color_name, color_hex: p.color_hex, parts: [] };
    byColor[k].parts.push(p);
  }
  const sorted = Object.values(byColor).sort((a, b) => a.color_name.localeCompare(b.color_name));

  let markup = html``;
  for (const grp of sorted) {
    const colorDot = grp.color_hex
      ? html`<span class="color-dot dot-14 dot-gap-6" data-color-hex="${escHex(grp.color_hex, 'var(--s300)')}"></span>`
      : '';
    markup = html`${markup}${html`<div class="space-bottom-15"><div class="pl-group-title">${colorDot}${colorName(grp.color_name)} <span class="text-3-mut fw-normal">${tText('pl.types', { n: grp.parts.length })}</span></div><div>`}`;
    markup = html`${markup}${html`<div class="pl-row pl-head"><span class="pl-col-image"></span><span class="pl-col-number">${tText('col.nr')}</span><span class="grow">${tText('pl.col_name')}</span><span class="pl-col-amount">${tText('pl.col_needed')}</span><span class="pl-col nowrap">${tText('pl.col_have')}</span></div>`}`;
    for (const p of grp.parts.sort((a, b) =>
      (a.bl_part_number || a.part_number).localeCompare(b.bl_part_number || b.part_number, undefined, {
        numeric: true,
      }),
    ))
      markup = html`${markup}${plPartRow(p)}`;
    markup = html`${markup}</div></div>`;
  }
  // Summary shown in status bar above table
  setHtml(byId('pl-result'), markup);
}

function plInit() {
  plRenderSets();
}

function plReset() {
  buildList.sets = [];
  buildList.parts = null;
  byId('pl-result').replaceChildren();
  byId('pl-status').textContent = '';
  plExportStatus();
  plRenderSets();
}

// ── Register handlers with the dispatcher (see js/core/registry.js) ─────────────
registerActions({
  plAddSet,
  plFillStock,
  plGenerate,
  plRemoveSet,
  plReset,
});

/** An expired session shows the login above the page: the build list is hidden from whoever sits there. */
subscribe('loggedOut', () => {
  resetPartsList();
  const plResult = byId('pl-result');
  if (plResult) plResult.replaceChildren();
  const plSetsEl = byId('pl-sets');
  if (plSetsEl) plSetsEl.replaceChildren();
  const plStatus = byId('pl-status');
  if (plStatus) plStatus.textContent = '';
  ['btn-pl-pdf', 'btn-pl-bl', 'pl-bl-condition', 'pl-stock-row'].forEach(id => {
    const el = byId(id);
    if (el) el.hidden = true;
  });
});
// Runs before the row's own change handler, which saves what the field shows (the dispatcher sits higher up).
byId('pl-result').addEventListener('change', ev => {
  const el = ev.target;
  if (el instanceof HTMLInputElement && el.matches('.pl-have-input') && parseInt(el.value, 10) < 0) el.value = '0';
});
// The page arrives with its first opening, long after the app started: draw it now.
plInit();

function resetPartsList() {
  buildList.parts = null;
  buildList.sets = [];
}
