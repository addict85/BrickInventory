import { registerActions } from './registry.js';
import { colorName, locale, tRaw } from '../i18n.js';
import { escHex, esc, html } from './escaping.js';
import { api } from './api.js';
import { imageTag, placeholderContent, imgUrl, thumbUrl } from './images.js';
import { emptyState, ico, G, buttonBusy, queryAll, setHtml } from './dom.js';
import { fieldError, isSetNumber } from './form.js';
import { showError } from './messages.js';
import { subscribe } from './events.js';
import { buildList } from './build-list-state.js';
import { reportTo } from './error-capture.js';
import { viewState } from './view-state.js';

const initState = viewState(() => ({
  // The build list (Bauliste): sets in, parts list out, compared with the own stock. Its state is
  // in build-list-state.js, the PDF and BrickLink exports in build-list-export.js.
  // ── PARTS LIST (temporary parts list, resets on page leave) ─────────────────
  /** @typedef {import('./build-list-state.js').PlSet} PlSet */
  /** @typedef {import('./build-list-state.js').PlPart} PlPart */
  /** @typedef {import('./build-list-state.js').MissingPart} MissingPart */
  /** Counts the runs of plGenerate: a fast second addition overtakes the first, and only the last one
   * draws. */
  plRun: 0,
}));

/** Adding recomputes the list right away: a second step "create" was regularly forgotten. */
async function plAddSet() {
  const raw = G('pl-setnr').value.trim();
  if (!raw) {
    fieldError('pl-setnr', tRaw('common.enter_set_number'));
    return;
  }
  // Support comma-separated input
  const nrs = raw
    .split(',')
    .map(s => s.trim().replace(/\s/g, ''))
    .filter(Boolean);
  const wrong = nrs.filter(nr => !isSetNumber(nr));
  if (wrong.length) {
    fieldError('pl-setnr', tRaw('gallery.add.number_invalid', { num: wrong.join(', ') }));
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
  G('pl-setnr').value = '';
  G('pl-setnr').focus();
  plRenderSets();
  await Promise.all(names);
  await plGenerate();
}

G('pl-setnr')?.addEventListener('keydown', e => e.key === 'Enter' && plAddSet());

export function plRenderSets() {
  const c = G('pl-sets');
  if (!c) return;
  // Resetting only has something to do once there are sets or a finished list.
  G('btn-pl-reset').disabled = !buildList.sets.length && !buildList.parts;
  // Without a set there is nothing to recompute; what to do is said once by the empty state.
  G('btn-pl-gen').hidden = !buildList.sets.length;
  if (!buildList.sets.length) {
    setHtml(c, emptyState({ ico: 'list', titleKey: 'pl.no_sets', textKey: 'pl.empty_like' }));
    return;
  }
  setHtml(
    c,
    buildList.sets.map(
      (s, i) => html`
    <div class="pl-chip${s.unknown ? ' unknown' : ''}">
      <span class="pl-chip-nr">${s.set_number}</span>
      <span class="pl-chip-name">${s.unknown ? html`${'— '}${tRaw('pl.not_in_catalog')}` : s.name !== s.set_number ? html`${'— '}${s.name}` : ''}</span>
      <button type="button" class="pl-chip-remove" data-click="plRemoveSet" data-arg="${i}" aria-label="${tRaw('pl.remove', { set: s.set_number })}">${ico('close')}</button>
    </div>`,
    ),
  );
}
// Call moved to startApp() (js/init.js), which js/main.js calls AFTER all modules have been evaluated.
// In the module body it ran too early: with mutual imports the translation object from i18n.js is then not
// initialized yet, and t() throws.

/**
 * @param {number} i
 */
function plRemoveSet(i) {
  buildList.sets.splice(i, 1);
  buildList.parts = null;
  G('pl-result').replaceChildren();
  G('pl-status').textContent = '';
  plExportStatus();
  plRenderSets();
  if (buildList.sets.length) plGenerate();
}

/** Merging happens by the Rebrickable number, because the inventory is queried by it: several mold
 * variants share one BrickLink number, and merged by it the demand would count twice, the inventory once.
 * @param {Record<string, PlPart>} combined @param {string} setNumber @param {Record<string, number>} rbToBlColor
 * @returns {Promise<boolean>} false when the list could not be read */
async function plAddSetParts(combined, setNumber, rbToBlColor) {
  const d = await api('GET', `/v2/sets/${encodeURIComponent(setNumber)}/parts-list`);
  if (!d.success) return false;
  for (const p of d.parts || []) {
    const key = `${p.part_number}|${p.color_id || 0}`;
    const quantity = parseInt(String(p.total_quantity || 1), 10);
    if (combined[key]) {
      combined[key].quantity += quantity;
      continue;
    }
    combined[key] = {
      part_number: p.part_number,
      bl_part_number: p.bl_part_number || p.part_number,
      part_name: p.part_name || p.part_number,
      color_name: p.color_name || '–',
      color_hex: p.color_hex || null,
      color_id: p.color_id || 0,
      bl_color_id: p.bl_color_id ?? rbToBlColor[p.color_id] ?? null,
      quantity,
      image_local: null,
      image_url: p.image_url || null,
    };
  }
  return true;
}

/** @param {Record<string, PlPart>} combined @param {string} setNumber */
async function plAddSetFigs(combined, setNumber) {
  const dm = await api('GET', `/v2/sets/${encodeURIComponent(setNumber)}/minifigs-list`);
  if (!dm?.success) return;
  for (const f of dm.figs || []) {
    const figQty = parseInt(String(f.quantity || 1), 10);
    const key = `fig:${esc(f.fig_number)}`;
    if (combined[key]) {
      combined[key].quantity += figQty;
      continue;
    }
    combined[key] = {
      part_number: f.fig_number,
      bl_part_number: f.fig_number,
      part_name: f.fig_name || f.fig_number,
      color_name: tRaw('detail.minifigs'),
      color_hex: 'f5a800',
      color_id: 0,
      quantity: figQty,
      image_url: f.image_url || null,
      is_fig: true,
    };
  }
}

/** The RB→BL color mapping from the server (rb_colors.bl_color_id); without it the BL color stays open. */
async function plColorMap() {
  try {
    const cm = await api('GET', '/v2/parts/bl-color-map');
    // The values are color numbers; the contract only names the map as open (Record<string, unknown>).
    if (cm?.success) return /** @type {Record<string, number>} */ (cm.map);
  } catch (_) {}
  return /** @type {Record<string, number>} */ ({});
}

/** @param {number} errors @param {{ set_number: string }[]} known @param {{ set_number: string }[]} unknown */
function plSummary(errors, known, unknown) {
  const parts = (buildList.parts || []).reduce((s, x) => s + (Number(x.quantity) || 0), 0).toLocaleString(locale());
  return (
    `${tRaw('pl.summary_parts', { n: (buildList.parts || []).length, parts })} ${tRaw('pl.summary_sets', { n: known.length })}` +
    (errors ? ` (${tRaw('monitor.errors_n', { n: errors })})` : '') +
    (unknown.length
      ? ` · ${tRaw('pl.unknown_n', { n: unknown.length, numbers: unknown.map(s => s.set_number).join(', ') })}`
      : '')
  );
}

async function plGenerate() {
  // A typed number not yet added counts too: "create" should not fail because of a forgotten click.
  if (G('pl-setnr')?.value.trim()) {
    // plAddSet computes by itself; if the number is still in the field afterwards, it was invalid (said at the field).
    await plAddSet();
    return;
  }
  if (!buildList.sets.length) {
    fieldError('pl-setnr', tRaw('pl.first_set'));
    return;
  }
  const run = ++initState.plRun;
  G('pl-status').textContent = tRaw('pl.loading_lists');
  G('btn-pl-gen').disabled = true;
  G('pl-result').replaceChildren();
  buildList.parts = null;
  plExportStatus();

  /** @type {Record<string, PlPart>} key "part number|color" or "fig:number" */
  const combined = {};
  let errors = 0;
  const rbToBlColor = await plColorMap();
  buildList.rbToBl = rbToBlColor;

  const known = buildList.sets.filter(s => !s.unknown),
    unknown = buildList.sets.filter(s => s.unknown);
  for (const s of known) {
    G('pl-status').textContent = tRaw('pl.loading_set', { set: s.set_number });
    // Use user-independent CSV endpoints (work for all users regardless of import history)
    try {
      if (!(await plAddSetParts(combined, s.set_number, rbToBlColor))) errors++;
    } catch (e) {
      console.error('plGenerate parts error for', s.set_number, e);
      errors++;
    }
    try {
      await plAddSetFigs(combined, s.set_number);
    } catch (e) {
      console.error('plGenerate figs error for', s.set_number, e);
    }
  }

  if (run !== initState.plRun) return;
  buildList.parts = Object.values(combined);
  G('pl-status').textContent = plSummary(errors, known, unknown);
  G('btn-pl-gen').disabled = false;
  plRenderTable(errors);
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
async function plFillStock() {
  const fields = /** @type {HTMLInputElement[]} */ (queryAll('.pl-have-input'));
  if (!fields.length) return;
  const onlyLose = !!G('pl-stock-lose')?.checked;

  // `data-key` is `<rbPartNum>__<rbColorId>` — the Rebrickable notation.
  // Exactly that is also in the own parts table; the BrickLink number next to it is only there for the export
  // and is no good for the reconciliation.
  const parts = fields
    .map(el => {
      const [num, color] = String(el.dataset.key || '').split('__');
      return { part_number: num, color_id: parseInt(color, 10) || 0 };
    })
    .filter(t => t.part_number);

  const b = G('btn-pl-stock');
  const free = buttonBusy(b);
  // The scope comes from THIS view, no longer from the parts tab.
  // `own` and `all` are the names the server knows anyway
  // (src/household/household.ts, parseScopeMode) — so the choice is only a different operation of the same thing,
  // not a second concept next to it.
  const withSubs = !!G('pl-stock-subs')?.checked;
  const d = await api('POST', `/v2/parts/owned${withSubs ? '' : '?accounts=own'}`, { parts: parts });
  free();
  if (!d?.success) {
    showError(d);
    return;
  }

  const { hit, missing, missingKinds } = plApplyHoldings(fields, d.holding, onlyLose);

  const status = G('pl-status');
  if (!status) return;
  if (!hit) status.textContent = tRaw('pl.owned_none');
  else if (!missingKinds) status.textContent = tRaw('pl.owned_complete');
  else
    status.textContent =
      tRaw('pl.owned_filled', { n: hit, m: fields.length }) +
      ' ' +
      tRaw('pl.owned_missing', { n: missing, m: missingKinds });
}

/** Export and inventory only once the list has parts: an empty file helps nobody.
 * On the phone collapsed the first time, so that the result comes first. */
function plExportStatus() {
  const box = G('pl-export'),
    options = /** @type {HTMLDetailsElement | null} */ (document.getElementById('pl-options'));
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
  for (const id of ['btn-pl-pdf', 'btn-pl-bl', 'pl-bl-condition']) G(id).disabled = empty;
}

/** One row of the parts list. @param {PlPart} p */
function plPartRow(p) {
  // Build image source: prefer local cached file, then stored URL, then Rebrickable CDN
  const imgSrc = p.image_url || '';
  const img = imgSrc
    ? imageTag({ src: imgUrl(thumbUrl(imgSrc) || imgSrc, true), alt: '', class: 'image-44', ph: 'teil' })
    : html`<span class="image-ph image-44" aria-hidden="true">${placeholderContent('teil')}</span>`;
  const pkey = `${p.part_number}__${p.color_id || 0}`;
  // No fallback to the Rebrickable color number: that would yield a valid file with the wrong color.
  // Empty means unknown; plExportBricklink leaves such items out and names them.
  const blColorId = p.bl_color_id ?? buildList.rbToBl[p.color_id] ?? '';
  return html`<div data-style="display:flex;align-items:center;gap:10px;padding:5px 4px;border-bottom:1px solid var(--bdr)">${img}<span data-style="font-family:monospace;font-size:var(--fs-2);color:var(--b600);min-width:65px;flex-shrink:0" title="Rebrickable: ${p.part_number}">${p.bl_part_number || p.part_number}</span><span data-style="flex:1;font-size:var(--fs-3)">${p.part_name}</span><span data-style="font-weight:700;font-size:var(--fs-3);width:6.5em;text-align:right;flex-shrink:0">×${p.quantity.toLocaleString(locale())}</span><span data-style="width:6.5em;flex-shrink:0;padding-left:6px"><input inputmode="numeric" type="number" min="0" value="0" data-key="${pkey}" data-need="${p.quantity}" data-part="${p.bl_part_number || p.part_number}" data-color="${blColorId}" data-rb-color="${p.color_id || 0}" data-color-name="${p.color_name || ''}" data-type="${(p.bl_part_number || p.part_number || 'P').startsWith('fig-') ? 'M' : 'P'}" class="pl-have-input" aria-label="${tRaw('pl.col_have')}: ${p.bl_part_number || p.part_number} ${p.color_name || ''}" data-style="width:58px;height:28px;border:1px solid var(--field-border);border-radius:5px;padding:0 6px;font-size:var(--fs-2);text-align:center" /></span></div>`;
}

function plRenderTable(error = 0) {
  if (!buildList.parts?.length) {
    // Name the cause: missing parts lists come from the Rebrickable catalog, not from the input.
    setHtml(
      G('pl-result'),
      emptyState({
        ico: 'warning',
        titleKey: error ? 'pl.empty_error_title' : 'pl.empty_title',
        textKey: error ? 'pl.empty_error_text' : 'pl.empty_text',
        button: { textKey: 'list.again', click: 'plGenerate', ico: 'refresh', kind: 'bs' },
      }),
    );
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
      ? html`<span data-style="display:inline-block;width:14px;height:14px;border-radius:50%;border:1px solid rgba(0,0,0,.15);vertical-align:middle;margin-right:6px" data-color-hex="${escHex(grp.color_hex, 'var(--s300)')}"></span>`
      : '';
    markup = html`${markup}${html`<div data-style="margin-bottom:1.5rem"><div data-style="font-weight:700;font-size:var(--fs-4);padding:6px 0;border-bottom:2px solid var(--b200);margin-bottom:.5rem;color:var(--b700)">${colorDot}${colorName(grp.color_name)} <span data-style="font-weight:400;color:var(--mut);font-size:var(--fs-3)">${tRaw('pl.types', { n: grp.parts.length })}</span></div><div>`}`;
    markup = html`${markup}${html`<div data-style="display:flex;align-items:center;gap:10px;padding:3px 4px;font-size:var(--fs-0);font-weight:700;color:var(--mut);text-transform:uppercase;letter-spacing:.4px;border-bottom:1.5px solid var(--b200)"><span data-style="width:44px;flex-shrink:0"></span><span data-style="min-width:65px;flex-shrink:0">${tRaw('col.nr')}</span><span data-style="flex:1">${tRaw('pl.col_name')}</span><span data-style="width:6.5em;text-align:right;flex-shrink:0;white-space:nowrap">${tRaw('pl.col_needed')}</span><span data-style="width:6.5em;padding-left:6px;flex-shrink:0;white-space:nowrap">${tRaw('pl.col_have')}</span></div>`}`;
    for (const p of grp.parts.sort((a, b) =>
      (a.bl_part_number || a.part_number).localeCompare(b.bl_part_number || b.part_number, undefined, {
        numeric: true,
      }),
    ))
      markup = html`${markup}${plPartRow(p)}`;
    markup = html`${markup}</div></div>`;
  }
  // Summary shown in status bar above table
  setHtml(G('pl-result'), markup);
}

export function plInit() {
  plRenderSets();
}

function plReset() {
  buildList.sets = [];
  buildList.parts = null;
  G('pl-result').replaceChildren();
  G('pl-status').textContent = '';
  plExportStatus();
  plRenderSets();
}

// ── Register handlers with the dispatcher (see js/registry.js) ─────────────
/**
 * View choice cards/table for parts and minifigures: the same buttons as for the sets. The value still lives
 * in the (hidden) select field on which the load and draw logic depends.
 * @param {string} id
 * @param {string} value
 */
function chooseView(id, value) {
  const field = G(id);
  if (!field || field.value === value) return;
  field.value = value;
  queryAll(`[data-click="chooseView"][data-arg="${id}"]`).forEach(b => {
    const on = b.dataset.arg2 === value;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  field.dispatchEvent(new Event('change', { bubbles: true }));
}

registerActions({
  chooseView,
  plAddSet,
  plFillStock,
  plGenerate,
  plRemoveSet,
  plReset,
});

/**
 * Reset the parts list state (on logout).
 *
 * Imported bindings are read-only in ES modules. The function keeps the knowledge of what "empty" means for
 * this state where the state is defined.
 */
/** The build list of one account must not survive into the next login. */
subscribe('loggedOut', () => {
  resetPartsList();
  const plResult = G('pl-result');
  if (plResult) plResult.replaceChildren();
  const plSetsEl = G('pl-sets');
  if (plSetsEl) plSetsEl.replaceChildren();
  const plStatus = G('pl-status');
  if (plStatus) plStatus.textContent = '';
  ['btn-pl-pdf', 'btn-pl-bl', 'pl-bl-condition', 'pl-stock-row'].forEach(id => {
    const el = G(id);
    if (el) el.style.display = 'none';
  });
});
subscribe('appStart', () => plRenderSets());
subscribe('appShown', () => plInit());

export function resetPartsList() {
  buildList.parts = null;
  buildList.sets = [];
}
