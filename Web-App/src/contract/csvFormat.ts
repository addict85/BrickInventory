// CSV with correct quoting, so that an export can be read back unchanged with the matching import.
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { parse } from 'csv-parse';
import { errorText, failDomain, type Language } from '../infra/errorTexts';
import { readColumns, type CsvFileKind } from './csvColumns';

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

  // Also a time stamp from a spreadsheet: its day counts.
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ][\d:.,Z+-]*)?$/.exec(s);
  if (m) return realDate(Number(m[1]), Number(m[2]), Number(m[3]));

  m = /^(\d{1,2})[./](\d{1,2})[./](\d{2}|\d{4})$/.exec(s);
  if (!m) return null;
  const year = Number(m[3]);
  return realDate(m[3]!.length === 2 ? year + (year < 70 ? 2000 : 1900) : year, Number(m[2]), Number(m[1]));
}

function realDate(year: number, mon: number, day: number): string | null {
  if (day < 1 || day > 31 || mon < 1 || mon > 12) return null;
  // Check via a real date: the 31st of February does not exist; Date rolls it into the next month.
  const probe = new Date(Date.UTC(year, mon - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== mon - 1 || probe.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, '0')}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Hit the prototype chain instead of a data field. */
const DANGEROUS_COLUMNS = new Set(['__proto__', 'constructor', 'prototype']);

/** A record by its column names. `overlong` if values are left over: an unquoted 1,299.00 in a comma file is
 * two fields, and every field behind it would be read as its neighbour. */
function byColumn(header: string[], values: string[]): { record: CsvRow; extra: string[] } {
  const record: CsvRow = {};
  values.slice(0, header.length).forEach((value, i) => {
    if (!DANGEROUS_COLUMNS.has(header[i]!)) record[header[i]!] = value;
  });
  const extra = values.slice(header.length);
  return { record, extra: extra.some(v => v.trim() !== '') ? extra : [] };
}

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

/** `rows[i]` is the line of the file in which `records[i]` stands: blank lines would otherwise shift the count.
 * `overlong` holds the records with more fields than the header, each with the fields left over. */
export async function csvReadIn(csvText: string): Promise<{
  header: string[];
  records: CsvRow[];
  delimiter: string;
  skipped: number[];
  rows: number[];
  overlong: Map<CsvRow, string[]>;
}> {
  const text = String(csvText || '').replace(/^\uFEFF/, '');
  const firstLine = text.split('\n')[0] || '';
  const delimiter = firstLine.split(';').length > firstLine.split(',').length ? ';' : ',';

  const skipped: number[] = [];
  const parser = parse({
    skip_empty_lines: true,
    trim: true,
    delimiter,
    // Skip crooked rows and stray quotes instead of aborting everything.
    relax_column_count: true,
    relax_quotes: true,
    info: true,
  });
  const usable: CsvRow[] = [];
  const rows: number[] = [];
  const overlong = new Map<CsvRow, string[]>();
  let header: string[] | null = null;
  const lines: AsyncIterable<{ record: string[]; info: { lines: number } }> = Readable.from(pieces(text)).pipe(parser);
  for await (const { record: values, info } of lines) {
    if (!header) {
      header = values.map(name => name.trim());
      continue;
    }
    const { record, extra } = byColumn(header, values);
    // Rows without content count as skipped — that is what `relax_column_count` makes of a crooked row.
    if (!extra.length && !Object.values(record).some(v => v.trim() !== '')) {
      skipped.push(info.lines);
      continue;
    }
    usable.push(record);
    rows.push(info.lines);
    if (extra.length) overlong.set(record, extra);
  }

  return { header: header ?? [], records: usable, delimiter, skipped, rows, overlong };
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

/** `records` stays separate from `cleaned`: `total` names the rows of the file. */
export async function csvRowsFromRequest(
  text: string,
  file: CsvFileKind,
): Promise<{
  records: CsvRow[];
  cleaned: CsvRow[];
  skipped: number[];
  /** What the sender should know about the file as a whole: skipped rows, columns nobody read. */
  hint: (language: Language) => string | undefined;
  /** Refuses a row of `cleaned` that has more fields than the header. */
  checkLength: (row: CsvRow) => void;
}> {
  let read: Awaited<ReturnType<typeof csvReadIn>>;
  try {
    read = await csvReadIn(text);
  } catch (e) {
    // A file the parser gives up on is the sender's error, as for the set import, not a server fault.
    failDomain('invalid', 'csv_parse_error', { reason: e instanceof Error ? e.message : String(e) });
  }
  const columns = readColumns(read.header, file);
  // The apostrophe before formula characters is set by the own export; it is removed here.
  const cleaned = csvRowsClean(read.records);
  const tooLong = new Set(cleaned.filter((_, i) => read.overlong.has(read.records[i]!)));
  return {
    records: read.records,
    cleaned,
    skipped: read.skipped,
    hint: language => [skippedHint(read.skipped, language), columns(language)].filter(Boolean).join(' — ') || undefined,
    checkLength: row => {
      if (tooLong.has(row)) failDomain('invalid', 'csv_too_many_fields');
    },
  };
}

/** What every CSV import answers, in one place, so that both UIs get the same fields; `records` only counts. */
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
  hint?: string | undefined;
}) {
  return {
    added: d.added,
    updated: d.updated,
    errors: d.errors,
    total: d.records.length,
    results: d.results,
    skipped: d.skipped.length || undefined,
    skipped_hint: d.hint,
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
