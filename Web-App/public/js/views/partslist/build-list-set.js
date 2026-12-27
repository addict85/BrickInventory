// The build list opened for one set (#/bauliste?set=…, from its detail): every row starts complete, minus
// what was marked missing before, and each reduction is saved with the set. The list composed by hand
// waits meanwhile and comes back when the page opens without a set.

import { tText } from '../../../i18n.js';
import { registerActions } from '../../core/registry.js';
import { subscribe } from '../../core/events.js';
import { viewState } from '../../core/view-state.js';
import { buildList, partKey } from '../../components/build-list-state.js';
import { flushMissing, rememberMissing, unsavedMissing } from '../../components/missing-saves.js';
import { reimportParts } from '../../components/set-commands.js';
import { frameEmpty } from '../../components/view-frame.js';
import { api } from '../../generic/api.js';
import { byId } from '../../generic/dom.js';
import { counted } from '../../generic/format.js';
import { isSetNumber } from '../../generic/form.js';
import { backToSet } from '../../generic/router.js';
import { pathFor } from '../../generic/route-names.js';
import { plExportStatus, plFillStock, plGenerate, plRenderSets, plRenderTable } from './build-list.js';

/** @typedef {import('../../components/missing-saves.js').MissingList} MissingList */
/** @typedef {import('../../components/build-list-state.js').PlPart} PlPart */

const setView = viewState(() => ({
  /** The set the page is open for, '' for the list composed by hand. */
  number: '',
  /** Counts the openings: an answer for a set left in the meantime draws nothing. */
  run: 0,
  /** Whether reductions are saved: only for a set of the own household. */
  owned: false,
  /** Rows saved earlier that the list could not show, because reading it failed in part. @type {MissingList} */
  hidden: { parts: [], minifigs: [] },
  /** The list composed by hand, as it stood. @type {{ sets: import('../../components/build-list-state.js').PlSet[],
   *   parts: PlPart[] | null, have: Map<string, string>, status: string, typed: string } | null} */
  parked: null,
}));

const haveFields = () =>
  [...document.querySelectorAll('#pl-result .pl-have-input')].filter(e => e instanceof HTMLInputElement);

/** @param {HTMLInputElement} el */
const missingIn = el => Math.max(0, (parseInt(el.dataset.need ?? '', 10) || 0) - (parseInt(el.value, 10) || 0));

function park() {
  setView.parked = {
    sets: buildList.sets,
    parts: buildList.parts,
    have: new Map(haveFields().map(el => [el.dataset.key ?? '', el.value])),
    status: byId('pl-status').textContent,
    typed: byId('pl-setnr').value,
  };
}

/** @param {boolean} on */
function showFrame(on) {
  for (const id of ['pl-compose', 'pl-sets', 'btn-pl-bl']) byId(id).hidden = on;
  for (const id of ['pl-set-head', 'pl-set-bar']) byId(id).hidden = !on;
  byId('pl-stock-row').hidden = on && setView.owned;
  if (!on) return;
  byId('pl-set-title').textContent = setView.number;
  byId('pl-back').hidden = true;
  byId('pl-set-hint').textContent = '';
  byId('pl-set-bar').hidden = true;
}

function leaveSet() {
  if (!setView.number) return;
  flushMissing();
  setView.number = '';
  setView.run++;
  setView.owned = false;
  buildList.autosave = false;
  showFrame(false);
  const before = setView.parked;
  setView.parked = null;
  buildList.sets = before?.sets ?? [];
  buildList.parts = before?.parts ?? null;
  byId('pl-setnr').value = before?.typed ?? '';
  byId('pl-status').textContent = before?.status ?? '';
  byId('pl-result').replaceChildren();
  plRenderSets();
  if (buildList.parts) {
    buildList.presentOf = p => Number(before?.have.get(partKey(p)) ?? 0);
    plRenderTable();
    buildList.presentOf = null;
  } else if (buildList.sets.length) plGenerate();
  plExportStatus();
}

/** @param {string} setNumber @param {string} name @param {boolean} known */
function showHead(setNumber, name, known) {
  byId('pl-set-title').textContent = name === setNumber ? name : `${name} · ${setNumber}`;
  const back = byId('pl-back');
  back.hidden = !setView.owned;
  back.href = `#/${pathFor('gallery')}/set/${encodeURIComponent(setNumber)}`;
  byId('pl-back-text').textContent = tText('pl.back_to', { name });
  byId('pl-set-hint').textContent = known ? tText(setView.owned ? 'pl.set_hint' : 'pl.set_hint_foreign') : '';
  byId('pl-stock-row').hidden = setView.owned;
}

function countMissing() {
  const n = haveFields().reduce((sum, el) => sum + missingIn(el), 0);
  const out = byId('pl-missing');
  const text = n ? counted('common.n_missing', n) : tText('pl.set_complete');
  if (out.textContent !== text) out.textContent = text;
  out.classList.toggle('some', n > 0);
}

/** The whole list as the page shows it, plus what it could not show. @returns {MissingList} */
function currentList() {
  /** @type {MissingList} */
  const list = { parts: [...setView.hidden.parts], minifigs: [...setView.hidden.minifigs] };
  for (const el of haveFields()) {
    const quantity = missingIn(el);
    if (!quantity) continue;
    const [number = '', color] = String(el.dataset.key).split('__');
    if (el.dataset.type === 'M') list.minifigs.push({ fig_number: number, quantity });
    else list.parts.push({ part_number: number, color_id: Number(color) || 0, quantity });
  }
  return list;
}

const remember = () => rememberMissing(setView.number, currentList());

/** Stored amounts as "available" per row; a stored amount above today's need counts as nothing there.
 * @param {MissingList} stored @returns {(p: PlPart) => number} */
function presentAfter(stored) {
  /** @type {Map<string, number>} */
  const missing = new Map();
  for (const p of stored.parts) missing.set(`${p.part_number}__${p.color_id}`, p.quantity);
  for (const f of stored.minifigs) missing.set(`${f.fig_number}__0`, f.quantity);
  return p => Math.max(0, p.quantity - (missing.get(partKey(p)) ?? 0));
}

/** Rows the list no longer has (a corrected parts list) drop out of the saved one, so the set's count
 * matches the page. Only after a complete read: otherwise they are kept and merely not shown.
 * @param {MissingList} stored */
function settleUnknown(stored) {
  const shown = new Set(haveFields().map(el => el.dataset.key ?? ''));
  const hidden = {
    parts: stored.parts.filter(p => !shown.has(`${p.part_number}__${p.color_id}`)),
    minifigs: stored.minifigs.filter(f => !shown.has(`${f.fig_number}__0`)),
  };
  if (!hidden.parts.length && !hidden.minifigs.length) return;
  if (buildList.complete && shown.size) remember();
  else setView.hidden = hidden;
}

/** Without the saved list nothing is shown: the first change would overwrite it. */
function loadFailed() {
  frameEmpty(byId('pl-result'), {
    ico: 'warning',
    titleKey: 'pl.empty_error_title',
    textKey: 'pl.empty_error_text',
    button: { textKey: 'list.again', click: 'plOpenAgain', ico: 'refresh', kind: 'btn-secondary' },
  });
}

/** @param {string} setNumber @param {number} run */
async function readSet(setNumber, run) {
  const path = encodeURIComponent(setNumber);
  await flushMissing();
  const [info, saved] = await Promise.all([
    api('GET', `/v2/sets/info/${path}`),
    api('GET', `/v2/sets/${path}/missing-parts`),
  ]);
  if (run !== setView.run) return null;
  if (saved?.success) return { info, saved };
  loadFailed();
  return null;
}

/** Everything of the page before goes; the head and the bar come with the answers.
 * @param {string} setNumber @returns {number} this opening */
function clearFor(setNumber) {
  if (setView.number) flushMissing();
  else park();
  Object.assign(setView, { number: setNumber, owned: false, hidden: { parts: [], minifigs: [] } });
  Object.assign(buildList, { sets: [], parts: null, autosave: false });
  byId('pl-setnr').value = '';
  byId('pl-status').textContent = '';
  byId('pl-result').replaceChildren();
  showFrame(true);
  plExportStatus();
  return ++setView.run;
}

/** @param {string} raw the number as the address names it */
async function openSet(raw) {
  const setNumber = raw.includes('-') ? raw : `${raw}-1`;
  const run = clearFor(setNumber);
  const valid = isSetNumber(raw);
  byId('pl-status').textContent = valid ? tText('pl.loading_lists') : tText('gallery.add.number_invalid', { num: raw });
  const r = valid ? await readSet(setNumber, run) : null;
  if (!r) return;
  const info = r.info?.success ? r.info : null;
  const unknown = info?.in_catalog === false;
  const name = info?.name || setNumber;
  setView.owned = r.saved.owned;
  showHead(setNumber, name, !unknown);
  const stored = unsavedMissing(setNumber) ?? r.saved;
  buildList.sets = [{ set_number: setNumber, name, unknown }];
  buildList.autosave = setView.owned;
  buildList.presentOf = setView.owned ? presentAfter(stored) : null;
  await plGenerate();
  if (run !== setView.run) return;
  buildList.presentOf = null;
  await settleTable(stored, run);
}

/** The finished table: the own stock for a foreign set, and what is missing in the bar.
 * @param {MissingList} stored @param {number} run */
async function settleTable(stored, run) {
  if (!buildList.parts?.length) {
    if (setView.owned && buildList.complete) offerImport();
    return;
  }
  if (setView.owned) settleUnknown(stored);
  else await plFillStock();
  if (run !== setView.run) return;
  byId('pl-set-bar').hidden = false;
  countMissing();
}

/** An own set without a parts list: its import never came through. */
function offerImport() {
  frameEmpty(byId('pl-result'), {
    ico: 'warning',
    titleKey: 'pl.empty_title',
    textKey: 'pl.empty_text',
    button: { textKey: 'detail.reimport_parts', click: 'plReimport', ico: 'refresh', kind: 'btn-secondary' },
  });
}

async function plReimport() {
  const setNumber = setView.number;
  await reimportParts(setNumber);
  if (setNumber === setView.number) plOpenAgain();
}

function plOpenAgain() {
  openSet(byId('pl-set').value);
}

function applyAddress() {
  const raw = byId('pl-set').value.trim();
  if (raw) openSet(raw);
  else leaveSet();
}

/** The link stays one, so a new tab works; a plain click goes back to the detail it came from. @param {Event} ev */
function plBackToSet(ev) {
  if (ev instanceof MouseEvent && (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button > 0)) return;
  ev.preventDefault();
  flushMissing();
  backToSet(setView.number);
}

/** A field left or stepped: an emptied one counts as nothing there. */
function plShortfall() {
  countMissing();
  remember();
}

registerActions({ plBackToSet, plOpenAgain, plReimport, plShortfall });

// While typing the count follows at once; an emptied field waits for its number before it is saved.
byId('pl-result').addEventListener('input', ev => {
  if (!setView.number || !(ev.target instanceof HTMLInputElement)) return;
  countMissing();
  if (setView.owned && ev.target.value !== '') remember();
});
// The number is replaced, not extended: a tap into "4" followed by "3" must not read 43.
byId('pl-result').addEventListener('focusin', ev => {
  if (setView.number && ev.target instanceof HTMLInputElement) ev.target.select();
});
byId('pl-set').addEventListener('input', applyAddress);
// Another page came up over the list: what waits is saved now.
if (typeof MutationObserver === 'function')
  new MutationObserver(() => {
    if (setView.number && !byId('tab-partslist').classList.contains('active')) flushMissing();
  }).observe(byId('tab-partslist'), { attributes: true, attributeFilter: ['class'] });

subscribe('loggedOut', () => {
  setView.parked = null;
  byId('pl-set').value = '';
  leaveSet();
});

// The router fills the field as the page mounts, before this listens.
if (byId('pl-set').value) applyAddress();
