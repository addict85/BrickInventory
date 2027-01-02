/** Which columns a CSV import reads. A file of another kind is refused, because its first column would pass as the
 * numbers of this one; a column nobody reads is named, because its prices or dates are not booked. */
import { errorText, failDomain, type Language } from '../infra/errorTexts';

const NUMBERS = {
  part: ['part_number', 'Teilenummer', 'part_num'],
  fig: ['fig_number', 'Nummer', 'fig_num'],
  set: ['set_number', 'Setnummer', 'set_num'],
} as const;
type Numbers = keyof typeof NUMBERS;

// The German names are headers of earlier exports (compat: import-old-export-names); `csvSharedInput` reads SHARED.
const SHARED = ['quantity', 'Anzahl', 'unit_price', 'Preis', 'acquired_at', 'erfassungsdatum', 'condition', 'zustand'];
const FILES = {
  parts: { of: 'part', columns: [...SHARED, 'color_id', 'Farb-ID', 'color_name', 'Farbe', 'part_name', 'Name'] },
  minifigs: { of: 'fig', columns: [...SHARED, 'bl_fig_number', 'BrickLink-Nr', 'fig_name', 'Name'] },
  wanted: {
    of: 'set',
    columns: ['condition', 'zustand', 'Zustand', 'created_at', 'captured_at', 'Auf der Liste seit'],
  },
  alerts: {
    of: 'set',
    columns: [
      ...['condition', 'zustand', 'Zustand', 'direction', 'richtung', 'Richtung', 'threshold', 'schwelle', 'Schwelle'],
      ...['currency_code', 'currency'],
    ],
  },
} as const satisfies Record<string, { of: Numbers; columns: readonly string[] }>;
export type CsvFileKind = keyof typeof FILES;

/** "Nummer" alone says nothing about the kind: only names that belong to one of them count. */
export function refuseOtherFile(header: string[], of: Numbers): void {
  const has = (kind: Numbers) =>
    header.find(h => h.toLowerCase() !== 'nummer' && NUMBERS[kind].some(n => n.toLowerCase() === h.toLowerCase()));
  if (has(of)) return;
  for (const kind of ['part', 'fig', 'set'] as const) {
    const column = has(kind);
    if (column) failDomain('invalid', 'csv_wrong_file', { column });
  }
}

/** Refuses a file of another kind. @returns what the import says about its columns, null if every one was read */
export function readColumns(header: string[], file: CsvFileKind): (language: Language) => string | null {
  const { of, columns } = FILES[file];
  refuseOtherFile(header, of);
  const numbers: readonly string[] = NUMBERS[of];
  // Without one of its names the first column holds the numbers (the importers' fallback).
  const first = header.some(h => numbers.includes(h)) ? undefined : header[0];
  const unread = header.filter(h => h && h !== first && !numbers.includes(h) && !columns.some(c => c === h));
  return language =>
    [
      first && errorText('csv_first_column', language, { column: shortened(first) }),
      unread.length &&
        errorText('csv_columns_unread', language, { columns: unread.slice(0, 10).map(shortened).join(', ') }),
    ]
      .filter(Boolean)
      .join(' — ') || null;
}

const shortened = (name: string) => name.slice(0, 40);
