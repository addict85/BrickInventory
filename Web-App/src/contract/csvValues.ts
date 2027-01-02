/** Prices, conditions and dates of an imported file. A form can ask back, a file cannot: whatever is not
 * certain is refused with the row, never guessed and never dropped. */
import { DomainError, failDomain, type ErrorCode } from '../infra/errorTexts';
import { csvAny, csvDate, csvFirst, type CsvRow } from './csvFormat';

type Sign = '.' | ',';
export type AmountReader = (raw: unknown) => number | null;

/** Which currencies a sign or word before or after the amount can stand for. */
const MARKS: Record<string, readonly string[]> = {
  '€': ['EUR'],
  '£': ['GBP'],
  $: ['USD', 'CAD', 'AUD'],
  FR: ['CHF'],
  SFR: ['CHF'],
  KR: ['SEK', 'NOK', 'DKK'],
};
const CODE = /^[A-Z]{3}$/;

const MAX = 1_000_000;
const AMOUNT = /^([-−]?)(\p{L}{1,3}\.?|[€$£])?([-−]?)([\d.,]*\d[\d.,]*)(\p{L}{1,3}\.?|[€$£])?$/u;

/** Without spaces and apostrophes; "99.–" and "99.-" are whole francs. */
const bare = (raw: unknown) =>
  String(raw ?? '')
    .replace(/[\s'’`´]/g, '')
    .replace(/[.,][-–—]{1,2}$/, '');

/** The decimal sign of one number, null without decimals, 'unclear' for "1.299": a thousand or one point three. */
function decimalSign(digits: string): Sign | null | 'unclear' {
  const signs = digits.match(/[.,]/g) ?? [];
  const last = signs.at(-1) as Sign | undefined;
  if (!last) return null;
  if (signs.length > 1) return new Set(signs).size > 1 ? last : null;
  return /^[1-9]\d{0,2}[.,]\d{3}$/.test(digits) ? 'unclear' : last;
}

/** What the other prices of the file say: one program wrote them all. Null if they say nothing or disagree. */
function fileSign(samples: Iterable<unknown>): Sign | null {
  const seen = new Set<Sign>();
  for (const raw of samples) {
    const digits = AMOUNT.exec(bare(raw))?.[4] ?? '';
    const sign = decimalSign(digits);
    if (sign === '.' || sign === ',') seen.add(sign);
    else if (sign === null && /[.,]/.test(digits)) seen.add(digits.includes('.') ? ',' : '.');
  }
  return seen.size === 1 ? [...seen][0]! : null;
}

/** NaN if the groups of thousands are not groups of three. */
function numberFrom(digits: string, decimal: Sign | null): number {
  const at = decimal ? digits.lastIndexOf(decimal) : digits.length;
  const whole = digits.slice(0, at);
  if (decimal && whole.includes(decimal)) return NaN;
  const groups = whole.split(/[.,]/);
  if (groups.length > 1 && (!/^\d{1,3}$/.test(groups[0]!) || groups.slice(1).some(g => !/^\d{3}$/.test(g)))) return NaN;
  return Number(`${groups.join('') || '0'}.${digits.slice(at + 1) || '0'}`);
}

/** Reads the prices of one file like the forms do: 1'299.00, 1.299,00, 1,299.00, CHF 99.90, 99.–.
 * @param samples every price of the file, so that "1.299" can be settled by its neighbours
 * @param o.currency the account's: an amount in another one would be booked as if it were this one
 * @param o.decimal the sign, for a file whose format fixes it */
export function amountReader(samples: Iterable<unknown>, o: { currency?: string; decimal?: Sign } = {}): AmountReader {
  const usual = o.decimal ?? fileSign(samples);
  return raw => {
    const value = String(raw ?? '').trim();
    if (!value) return null;
    const refuse = (code: ErrorCode, vars = {}): never =>
      failDomain('invalid', code, { value: value.slice(0, 30), ...vars });
    const written = partsOf(raw);
    if (!written) return refuse('csv_price_invalid');
    checkMark(written.mark, o.currency, refuse);
    return inRange(written.negative, unsigned(written.digits, usual, refuse), refuse);
  };
}

type Refuse = (code: ErrorCode, vars?: object) => never;

/** One sign and one currency mark at most, else it is no amount. */
function partsOf(raw: unknown): { digits: string; negative: boolean; mark: string | undefined } | null {
  const [, sign, before, signAfter, digits, after] = AMOUNT.exec(bare(raw)) ?? [];
  if (!digits || (before && after) || (sign && signAfter)) return null;
  return { digits, negative: !!(sign || signAfter), mark: before ?? after };
}

function unsigned(digits: string, usual: Sign | null, refuse: Refuse): number {
  let decimal = decimalSign(digits);
  if (decimal === 'unclear') {
    if (!usual) return refuse('csv_price_ambiguous');
    decimal = digits.includes(usual) ? usual : null;
  }
  const amount = numberFrom(digits, decimal);
  return Number.isFinite(amount) ? amount : refuse('csv_price_invalid');
}

function inRange(negative: boolean, amount: number, refuse: Refuse): number {
  if (negative && amount > 0) refuse('csv_price_negative');
  if (amount > MAX) refuse('csv_price_too_high');
  return Math.round(amount * 10_000) / 10_000;
}

function checkMark(mark: string | undefined, account: string | undefined, refuse: Refuse) {
  if (!mark) return;
  const key = mark.replace(/\.$/, '').toUpperCase();
  const known = MARKS[key] ?? (CODE.test(key) ? [key] : null);
  if (!known) return refuse('csv_price_invalid');
  if (account && !known.includes(account.toUpperCase())) refuse('csv_price_currency', { currency: account });
}

/** An amount for an exported file: three decimals ("1.299") would read back as a thousand. */
export function amountForCsv(amount: unknown): string {
  if (amount === null || amount === undefined || amount === '') return '';
  const n = Number(amount);
  return Math.round(n * 100) / 100 === n ? String(n) : n.toFixed(4);
}

/** How the languages of the UI write the two conditions. */
const CONDITIONS: Record<string, 'N' | 'U' | null> = {
  '': null,
  ...Object.fromEntries(['N', 'NEW', 'NEU', 'NEUF', 'NUOVO'].map(w => [w, 'N'])),
  ...Object.fromEntries(['U', 'USED', 'GEBRAUCHT', 'OCCASION', 'USATO'].map(w => [w, 'U'])),
};

export function csvCondition(raw: unknown): 'N' | 'U' | null {
  const value = String(raw ?? '').trim();
  const known = Object.hasOwn(CONDITIONS, value.toUpperCase()) ? CONDITIONS[value.toUpperCase()] : undefined;
  if (known === undefined) failDomain('invalid', 'csv_condition_unknown', { value: value.slice(0, 20) });
  return known;
}

/** Turning "x" into a 1 and "-2" into a 2 would silently book something other than what is in the file. */
export function csvQuantity(raw: unknown): number {
  const s = String(raw ?? '').trim();
  if (s === '') return 1;
  if (!/^\d{1,6}$/.test(s) || Number(s) < 1) failDomain('invalid', 'csv_quantity_invalid', { value: s.slice(0, 20) });
  return Number(s);
}

/** The form's list knows only numbers; a name here would become "no color" and another part. */
export function csvColor(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (s && !/^\d{1,6}$/.test(s)) failDomain('invalid', 'csv_color_invalid', { value: s.slice(0, 20) });
  return s;
}

/** Today in the time zone furthest ahead: an import runs as a job and does not know where its account is. */
const latestToday = (now: Date) => new Date(now.getTime() + 14 * 3600_000).toISOString().slice(0, 10);

/** null only for an empty field: a purchase must not get today's date because its own was unreadable. A day to come
 * is a slip of the pen, as in the forms. */
export function csvDateOf(raw: unknown, now: Date): string | null {
  const value = String(raw ?? '').trim();
  const day = csvDate(value);
  if (value && !day) failDomain('invalid', 'csv_date_invalid', { value: value.slice(0, 20) });
  if (day && day > latestToday(now)) failDomain('invalid', 'csv_date_future', { value: value.slice(0, 20) });
  return day;
}

/** The columns every CSV import shares, under the field names of the input schema: the schema
 * (NewManualPart, NewManualMinifig) checks them like a form. Only what is particular to files happens
 * here: older German headers, the notations of prices, dates and conditions. */
export function csvSharedInput(row: CsvRow, price: AmountReader, now: Date) {
  return {
    quantity: csvQuantity(csvFirst(row, 'quantity', 'Anzahl')),
    unit_price: price(unitPriceOf(row)),
    acquired_at: csvDateOf(csvFirst(row, 'acquired_at', 'erfassungsdatum'), now),
    condition: csvCondition(csvFirst(row, 'condition', 'zustand')),
  };
}
export const unitPriceOf = (row: CsvRow) => csvAny(row, 'unit_price', 'Preis');

/** What a reader refused, as data: the set import carries it into the preview and the job. */
export function refusal(e: unknown): { code: ErrorCode; vars: Record<string, string | number> } {
  if (e instanceof DomainError) return { code: e.code, vars: e.vars ?? {} };
  throw e;
}
