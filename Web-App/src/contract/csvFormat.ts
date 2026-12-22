// CSV with correct quoting, so that an export can be read back unchanged with the matching import.
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { parse } from 'csv-parse';
import { errorText, failDomain, type Language } from '../infra/errorTexts';

/** Tab and carriage return belong to it: Excel reads them as separators
 * and treats the following field as a formula again. Also after whitespace and in
 * full width (＝＋－＠): some programs trim or fold them. */
const FORMULA_START = /^[\s\u3000]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]|^[\t\r\n]/;
/** Comma, semicolon (German Excel) and tab separate fields, CR and LF rows. */
const MUST_IN_QUOTE = /[",;\t\r\n]/;

// Excel executed a field with = when opening.
function defuse(s: string): string {
  if (!FORMULA_START.test(s)) return s;
  if (/^\s*-?\d+([.,]\d+)?\s*$/.test(s)) return s; // plain number, negative too
  return "'" + s;
}

// `unknown`: values from parsed CSV rows are not necessarily strings.
export function defusingUndo(v: unknown) {
  if (typeof v !== 'string') return v;
  if (v.length > 1 && v[0] === "'" && FORMULA_START.test(v.slice(1))) return v.slice(1);
  return v;
}

/** A row read in; with `columns` csv-parse delivers every value as text. */
export type CsvRow = Record<string, string>;

/** Behind every parse() of the import paths, so that an own export is read back
 * unchanged. */
function csvRowsClean(records: CsvRow[]): CsvRow[] {
  return records.map(row => {
    const out: CsvRow = {};
    for (const [k, v] of Object.entries(row)) out[k] = defusingUndo(v) as string;
    return out;
  });
}

function csvField(v: unknown) {
  if (v === null || v === undefined) return '';
  const s = defuse(String(v));
  if (MUST_IN_QUOTE.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/** toCsv() for rows that arrive in batches (cursorBatches): one chunk of text per batch, the same quoting. */
export async function* csvChunks<R extends Record<string, unknown>>(
  headers: string[],
  batches: AsyncIterable<R[]>,
  map: (row: R) => Record<string, unknown> = row => row,
): AsyncGenerator<string, void, undefined> {
  yield headers.join(',') + '\r\n';
  for await (const rows of batches)
    yield rows
      .map(row => {
        const mapped = map(row);
        return headers.map(h => csvField(mapped[h])).join(',') + '\r\n';
      })
      .join('');
}

/** The chunks joined, for a caller that needs the whole file. */
export async function csvText(chunks: AsyncIterable<string>): Promise<string> {
  let text = '';
  for await (const chunk of chunks) text += chunk;
  return text;
}

export function toCsv(headers: string[], rows: Record<string, unknown>[]) {
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(headers.map((h: string) => csvField(row[h])).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

/** @returns ISO date or null if nothing usable is in it */
export function csvDate(raw: unknown) {
  const s = String(raw ?? '').trim();
  if (!s) return null;

  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;

  m = /^(\d{1,2})[./](\d{1,2})[./](\d{2}|\d{4})$/.exec(s);
  return m ? swissDate(m) : null;
}

function swissDate(m: RegExpExecArray): string | null {
  const day = parseInt(m[1] ?? '', 10),
    mon = parseInt(m[2] ?? '', 10);
  let year = parseInt(m[3] ?? '', 10);
  if ((m[3] ?? '').length === 2) year += year < 70 ? 2000 : 1900;
  if (day < 1 || day > 31 || mon < 1 || mon > 12) return null;
  // Check via a real date: the 31st of February does not exist; Date rolls it into the next month.
  const probe = new Date(Date.UTC(year, mon - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== mon - 1 || probe.getUTCDate() !== day) return null;
  return `${year}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Hit the prototype chain instead of a data field. */
const DANGEROUS_COLUMNS = new Set(['__proto__', 'constructor', 'prototype']);

/** Parsing a file of several megabytes takes a while: in pieces, so the event loop keeps answering
 * other requests between them. A stream alone hands pieces on in microtasks and never lets the loop turn,
 * hence the wait for the next turn after each one. A piece never ends inside a surrogate pair. */
const PIECE = 64 * 1024;
async function* pieces(text: string): AsyncGenerator<string> {
  for (let i = 0; i < text.length; ) {
    let end = Math.min(text.length, i + PIECE);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end++;
    yield text.slice(i, end);
    i = end;
    await nextTurn();
  }
}

/** `rows[i]` is the line of the file in which `records[i]` stands: blank lines would otherwise shift the count. */
export async function csvReadIn(csvText: string): Promise<{
  records: CsvRow[];
  delimiter: string;
  skipped: number[];
  rows: number[];
}> {
  const text = String(csvText || '').replace(/^\uFEFF/, '');
  const firstLine = text.split('\n')[0] || '';
  const delimiter = firstLine.split(';').length > firstLine.split(',').length ? ';' : ',';

  const skipped: number[] = [];
  const parser = parse({
    // Filter the header row: `columns: true` turns `__proto__` into a
    // key that writes into the prototype chain.
    columns: (header: string[]) =>
      header.map(name => {
        const clean = String(name || '').trim();
        return DANGEROUS_COLUMNS.has(clean) ? false : clean;
      }),
    skip_empty_lines: true,
    trim: true,
    delimiter,
    // Skip crooked rows and stray quotes instead of aborting everything.
    relax_column_count: true,
    relax_quotes: true,
    info: true,
  });
  const records: { record: CsvRow; info: { lines: number } }[] = [];
  for await (const r of Readable.from(pieces(text)).pipe(parser)) records.push(r);

  // Rows without content count as skipped — that is what `relax_column_count` makes of a crooked row.
  const usable: CsvRow[] = [];
  const rows: number[] = [];
  records.forEach(({ record: r, info }) => {
    const values = Object.values(r).map(v => String(v ?? '').trim());
    if (values.some(v => v !== '')) {
      usable.push(r);
      rows.push(info.lines);
    } else skipped.push(info.lines);
  });

  return { records: usable, delimiter, skipped, rows };
}

/** At most ten line numbers, otherwise the message gets longer than helpful. */
export function rowsList(rows: number[]): string {
  return rows.slice(0, 10).join(', ') + (rows.length > 10 ? ', …' : '');
}

export function skippedHint(rows: number[], language: Language = 'de'): string | null {
  if (!rows.length) return null;
  return errorText('csv_skipped', language, { count: rows.length, rows: rowsList(rows) });
}

/** Older exports and hand-made files name the columns in German: the first of the
 * given headers that is present (`??`) or filled (`||`) wins. As strings, the German
 * headers stay what they are, values from outside. */
export const csvAny = (row: CsvRow, ...headers: string[]): string | undefined =>
  headers.map(h => row[h]).find(v => v != null);
export const csvFirst = (row: CsvRow, ...headers: string[]): string | undefined =>
  headers.map(h => row[h]).find(v => !!v);

/** The columns every CSV import shares, under the field names of the input schema: the schema
 * (NewManualPart, NewManualMinifig) checks them like a form. Only what is particular to files happens
 * here: older German headers, dates as dd.mm.yyyy, a condition in lower case. */
export function csvSharedInput(row: CsvRow) {
  return {
    quantity: csvFirst(row, 'quantity', 'Anzahl'),
    unit_price: csvAny(row, 'unit_price', 'Preis'),
    acquired_at: csvDate(csvFirst(row, 'acquired_at', 'erfassungsdatum')),
    condition: csvFirst(row, 'condition', 'zustand')?.trim().toUpperCase() || null,
  };
}

/** `records` stays separate from `cleaned`: `total` names the rows of the file. */
export async function csvRowsFromRequest(text: string): Promise<{
  records: CsvRow[];
  cleaned: CsvRow[];
  skipped: number[];
}> {
  let read: Awaited<ReturnType<typeof csvReadIn>>;
  try {
    read = await csvReadIn(text);
  } catch (e) {
    // A file the parser gives up on is the sender's error, as for the set import, not a server fault.
    failDomain('invalid', 'csv_parse_error', { reason: e instanceof Error ? e.message : String(e) });
  }
  return {
    records: read.records,
    // The apostrophe before formula characters is set by the own export; it is removed here.
    cleaned: csvRowsClean(read.records),
    skipped: read.skipped,
  };
}

/** In one place, so that both UIs get the same fields. */
/** What every CSV import answers; `records` only counts. */
export interface ImportRowsResult {
  set_number?: string;
  action?: string;
  error?: string | null;
  isWarning?: boolean;
  success?: boolean;
  [field: string]: unknown;
}
export function csvImportReport(d: {
  added: number;
  updated: number;
  errors: number;
  records: unknown[];
  results: ImportRowsResult[];
  skipped: number[];
}) {
  return {
    added: d.added,
    updated: d.updated,
    errors: d.errors,
    total: d.records.length,
    results: d.results,
    skipped: d.skipped.length || undefined,
    skipped_hint: skippedHint(d.skipped) || undefined,
  };
}
export type CsvImportReport = ReturnType<typeof csvImportReport>;

/** The rows of a CSV file as arrays of text, read as a stream: a catalog file of a hundred megabytes never sits
 * in memory whole, and a quoted field may span lines. `onBytes` counts what was read, for a progress figure. */
export async function* csvFileRows(file: string, onBytes?: (n: number) => void): AsyncGenerator<string[]> {
  const input = fs.createReadStream(file, { highWaterMark: 64 * 1024 });
  const parser = parse({
    bom: true,
    relax_column_count: true,
    skip_empty_lines: true,
    skip_records_with_empty_values: true,
  });
  input.on('error', e => parser.destroy(e));
  if (onBytes) input.on('data', d => onBytes(Buffer.byteLength(d)));
  input.pipe(parser);
  for await (const record of parser) yield record as string[];
}
