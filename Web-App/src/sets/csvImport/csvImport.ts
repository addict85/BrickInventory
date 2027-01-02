/** CSV import of the sets: read rows, start the job, report the state. */
import { textBefore, errorMessage, publicError } from '../../infra/error';
import { buildJobStatus } from '../../jobQueue';
import { normalizeSetNumber, possibleSetNumber } from '../../contract/setNumber';
import { csvReadIn, defusingUndo, rowsList, csvAny, csvFirst } from '../../contract/csvFormat';
import {
  amountForCsv,
  amountReader,
  csvCondition,
  csvDateOf,
  refusal,
  type AmountReader,
} from '../../contract/csvValues';
import { DEFAULT_CURRENCY } from '../../contract/currencies';
import { errorText, failDomain, type ErrorCode, type Language } from '../../infra/errorTexts';
import { randomUUID } from 'node:crypto';
import * as repo from '../repository/setDetail';
import { setQuantity } from '../repository/sets';
import { forgetJournal, journalOfRun, type JournalRow } from '../repository/importJournal';
import { deleteSetRows } from '../delete';
import { attempt } from '../../infra/result';
import type { SetsContext } from '../context';
import { lockInventories } from '../../../db/txLock';

export interface ImportRow {
  sn: string;
  qty: number;
  purchasePrice: number | null;
  condition: string | null;
  acquiredAt: string | null;
  /** The export's field `missing_parts` (missingParts.ts); only filled when the file has one. */
  missing?: string;
  row?: number;
  /** What the file said, for the list of failed rows that is corrected and read in again. */
  source?: Record<string, string>;
  /** Why the row cannot be booked, with what the sentence names. */
  error?: { code: ErrorCode; vars: Record<string, string | number> };
}

/** Turning "x" into a 1 and "-2" into a 2 would silently book something other than what is in the file. */
function csvQuantity(raw: string): number {
  const s = raw.trim();
  if (s === '') return 1;
  if (!/^\d{1,6}$/.test(s) || Number(s) < 1) failDomain('invalid', 'csv_quantity_invalid', { value: s.slice(0, 20) });
  return Number(s);
}

/** Header keys in lower case without BOM; values without the CSV defusing. */
function normalizedRow(raw: Record<string, unknown>): Record<string, string> {
  const row: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw))
    row[k.toLowerCase().trim().replace(/^﻿/, '')] = String(defusingUndo(v) ?? '');
  return row;
}

const priceOf = (row: Record<string, string>) =>
  csvAny(row, 'purchase_price', 'kaufpreis', 'einkaufspreis', 'price', 'preis');

const QUANTITY = ['quantity', 'anzahl', 'qty', 'menge'];
const CONDITION = ['condition', 'zustand', 'kondition'];
const ACQUIRED = ['acquired_at', 'gekauft am', 'kaufdatum', 'erfassungsdatum', 'datum'];

/** The row under the template's column names. Values stay as written, so that only the fault needs correcting;
 * a readable price is spelled out, because "1.299" was settled by neighbours the new file no longer has. */
function sourceOf(row: Record<string, string>, price: AmountReader): Record<string, string> {
  let paid = priceOf(row) ?? '';
  try {
    paid = amountForCsv(price(paid));
  } catch {
    // Unreadable is why the row failed: it goes back as it was.
  }
  const source = {
    quantity: csvAny(row, ...QUANTITY) ?? '',
    purchase_price: paid,
    condition: csvFirst(row, ...CONDITION) ?? '',
    acquired_at: csvFirst(row, ...ACQUIRED) ?? '',
    missing_parts: row.missing_parts ?? '',
  };
  return Object.fromEntries(Object.entries(source).filter(([, v]) => v.trim()));
}

function importRowOf(
  row: Record<string, string>,
  line: number | undefined,
  extra: string | undefined,
  price: AmountReader,
): ImportRow {
  const rawSn = csvFirst(row, 'set_number', 'setnummer', 'set') || Object.values(row)[0];
  const sn = rawSn ? textBefore(String(rawSn), ';').trim() : '';
  // The fields left over belong to the last column again: dropped, "1,299.00" would read back as a price of 1.
  const last = Object.keys(row).at(-1) ?? '';
  const source = sourceOf(extra === undefined ? row : { ...row, [last]: `${row[last]}${extra}` }, price);
  const base = {
    ...{ sn, qty: 0, purchasePrice: null, condition: null, acquiredAt: null, source },
    ...(line ? { row: line } : {}),
  };
  try {
    if (!sn) failDomain('invalid', 'csv_no_set_number');
    if (extra !== undefined) failDomain('invalid', 'csv_too_many_fields');
    return {
      ...base,
      qty: csvQuantity(csvAny(row, ...QUANTITY) ?? ''),
      purchasePrice: price(priceOf(row)),
      condition: csvCondition(csvFirst(row, ...CONDITION)),
      acquiredAt: csvDateOf(csvFirst(row, ...ACQUIRED)),
      ...(row.missing_parts?.trim() ? { missing: row.missing_parts.trim() } : {}),
    };
  } catch (e) {
    return { ...base, error: refusal(e) };
  }
}

/** Column names without case and BOM. `currency`: the account's, in which the prices are booked. */
export async function setCsvRows(text: string, currency?: string): Promise<{ rows: ImportRow[]; skipped: number[] }> {
  let parsed: Awaited<ReturnType<typeof csvReadIn>>;
  try {
    parsed = await csvReadIn(text);
  } catch (e) {
    failDomain('invalid', 'csv_parse_error', { reason: errorMessage(e) });
  }
  if (!parsed.records.length) {
    if (parsed.skipped.length) failDomain('invalid', 'csv_no_usable_row', { rows: rowsList(parsed.skipped) });
    failDomain('invalid', 'csv_no_data_rows');
  }
  const cleaned = parsed.records.map(normalizedRow);
  const price = amountReader(cleaned.map(priceOf), currency ? { currency } : {});
  const rows = cleaned.map((row, i) => {
    const extra = parsed.overlong.get(parsed.records[i]!);
    return importRowOf(row, parsed.rows[i], extra && ['', ...extra].join(parsed.delimiter), price);
  });
  return { rows, skipped: parsed.skipped };
}

const presentNumbers = async (k: SetsContext, userId: number) =>
  (await repo.setsWithQuantity(k.db, userId)).map(s => s.set_number);

/** For existing sets the import increases the quantity, the single capture rejects it: the UI asks. */
async function alreadyPresent(k: SetsContext, userId: number, rows: ImportRow[]): Promise<string[]> {
  const found = new Set(await presentNumbers(k, userId));
  const hits = rows
    .filter(r => !r.error)
    .map(r => normalizeSetNumber(r.sn))
    .filter(sn => found.has(sn));
  return [...new Set(hits)];
}

type PreviewError = { row: number | null; set_number: string; code: ErrorCode; error: string };

function rowError(r: ImportRow, sn: string, language: Language): PreviewError | null {
  const code: ErrorCode | null = r.error ? r.error.code : possibleSetNumber(sn) ? null : 'set_number_invalid';
  if (!code) return null;
  return { row: r.row ?? null, set_number: r.sn, code, error: errorText(code, language, r.error?.vars) };
}

/** What the import would do, row by row, without writing: a new set, another copy of a set already
 * there (or earlier in the file), or an error with its line. */
function previewOf(rows: ImportRow[], present: Set<string>, language: Language) {
  const seen = new Set(present);
  const errors: PreviewError[] = [];
  let fresh = 0,
    increased = 0;
  for (const r of rows) {
    const sn = r.error ? '' : normalizeSetNumber(r.sn);
    const error = rowError(r, sn, language);
    if (error) errors.push(error);
    else if (seen.has(sn)) increased++;
    else {
      fresh++;
      seen.add(sn);
    }
  }
  return { new_rows: fresh, increased_rows: increased, errors: errors.slice(0, 500) };
}

/** A running import of the same account is aborted; `checkOnly` only reads and previews. */
export async function startSetCsvImport(
  k: SetsContext,
  userId: number,
  text: string,
  checkOnly = false,
  language: Language = 'en',
) {
  const currency = String(await k.settings.userValue(userId, 'currency', DEFAULT_CURRENCY));
  const { rows, skipped } = await setCsvRows(text, currency);
  const existing = await alreadyPresent(k, userId, rows);
  if (checkOnly)
    return {
      total: rows.length,
      skipped,
      existing,
      started: false,
      preview: previewOf(rows, new Set(await presentNumbers(k, userId)), language),
    };
  const running = await k.jobTracking.jobGet(userId);
  if (running && running.status === 'running') await k.jobTracking.jobUpdate(userId, { status: 'cancelled' });
  const run = randomUUID();
  await forgetJournal(k.db, userId, { before: new Date(k.clock.now() - UNDO_WINDOW_MS) });
  await k.jobTracking.jobSet(userId, {
    status: 'running',
    total: rows.length,
    done: 0,
    current: null,
    results: JSON.stringify([]),
    error: null,
    run_id: run,
  });
  try {
    await k.jobQueue.enqueue('csv_import', { user_id: userId, run: run, rows }, { userId, maxAttempts: 3 });
  } catch (e) {
    await attempt(
      'csv-import:fehler vermerken',
      k.jobTracking.jobUpdate(userId, { status: 'error', error: publicError(e, 'csv-import:enqueue').error }, run),
    );
    throw e;
  }
  await k.jobTracking.reportJobStatus(userId);
  return { total: rows.length, skipped, existing, started: true };
}

/** As long as the "last import" entry offers the result (progress.js): later, other changes stand on top. */
const UNDO_WINDOW_MS = 24 * 3600_000;

/** A set the run created goes to the trash whole, unless copies were added since; every other booking
 * gives back exactly the quantity the run added. In one transaction, so a half undone run cannot remain. */
async function undoSet(t: SetsContext, userId: number, setNumber: string, rows: JournalRow[]) {
  const added = rows.reduce((n, r) => n + r.quantity, 0);
  if (rows.some(r => r.set_created) && (await setQuantity(t.db, 'one', userId, setNumber)) <= added) {
    await t.inventoryTrash.putInTrash('set', userId, setNumber);
    await deleteSetRows(t, [userId], setNumber);
    return 'removed' as const;
  }
  for (const r of rows) await t.inventory.acquisition.withdraw('set', r.acquisition_id, [userId], r.quantity);
  return 'reduced' as const;
}

/** Takes back the account's last CSV import run within UNDO_WINDOW_MS. */
export async function undoSetCsvImport(k: SetsContext, userId: number) {
  const state = await k.jobTracking.jobGet(userId);
  if (!state?.run_id || state.status === 'running') failDomain('conflict', 'import_undo_unavailable');
  const run = state.run_id;
  const since = new Date(k.clock.now() - UNDO_WINDOW_MS);
  return k.transact(async t => {
    const rows = await journalOfRun(t.db, userId, run, since);
    if (!rows.length) failDomain('conflict', 'import_undo_unavailable');
    const perSet = new Map<string, JournalRow[]>();
    for (const r of rows) perSet.set(r.set_number, [...(perSet.get(r.set_number) ?? []), r]);
    await lockInventories(
      t.db,
      [...perSet.keys()].map(key => ({ account: userId, key })),
    );
    let removed = 0,
      reduced = 0;
    for (const [setNumber, booked] of perSet)
      if ((await undoSet(t, userId, setNumber, booked)) === 'removed') removed++;
      else reduced++;
    await forgetJournal(t.db, userId, { run });
    return { sets_removed: removed, sets_reduced: reduced };
  });
}

export async function cancelSetCsvImport(k: SetsContext, userId: number) {
  // No catch: if recording fails, the import would keep running while the response said "aborted".
  await k.jobTracking.jobUpdate(userId, { status: 'cancelled' });
  await k.jobTracking.reportJobStatus(userId);
}

type Header = { headers?: Record<string, unknown> };

export async function csvImportState(k: SetsContext, uid: number, req: Header) {
  return buildJobStatus(await k.jobTracking.jobGet(uid), req);
}

/** In the open stream there is no status code any more: a read error becomes "no import". */
export async function csvImportStatusForStream(k: SetsContext, uid: number, req: Header, language: Language) {
  return buildJobStatus(await k.jobTracking.jobGet(uid), req, language);
}

/** Reports every state of this account's CSV import, from this and from other processes. */
export function subscribeCsvImportStatus(k: SetsContext, uid: number, report: () => void): () => void {
  return k.jobTracking.onImportStatus(account => {
    if (String(account) === String(uid)) report();
  });
}
