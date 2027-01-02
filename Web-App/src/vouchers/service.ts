/** A single account's vouchers: creating (also from a PDF), changing, deleting,
 * releases and balance. A refusal is a business error; the route only picks
 * the response. */
import fs from 'node:fs';
import path from 'node:path';
import { DomainError, asDuplicate, failDomain, type ErrorCode } from '../infra/errorTexts';
import { withoutMissingFile } from '../infra/error';
import type { VoucherRow } from './repository/vouchers';
import { VOUCHER_DIR, voucherFile, readVoucherPdf, readVoucherPdfOrNothing, writeVoucherPdf } from './voucherFiles';
import { countryAllowed, countryForCurrency } from './balanceLookup';
import { checkBalanceThrottled, type Locked } from './balanceThrottle';
import type { ParsedVoucher } from './pdfParsing';
import { EXPORT_MAX_BYTES, type ExportVoucher } from './pdfExport';
import { issueTicket } from './pdfTicket';
import { MAX_PAGES } from './pdfReader';
import { inPdfProcess } from './pdfProcess';
import type { VoucherContext } from './context';
import { PIN_MASK, voucherNumber, voucherPin, voucherCurrency, numberMask } from '../contract/voucherValues';
import { fillTemplate } from './templatePdf';
import { DEFAULT_CURRENCY } from '../contract/currencies';

export type { VoucherRow } from './repository/vouchers';

export const masked = (row: { number: string; pin: string | null }) => ({
  number: numberMask(row.number),
  pin: row.pin ? PIN_MASK : null,
});

type Checked = { number: string; pin: string | null; amount: number; currency: string | null };
/** What the contract has already checked (src/contract/vouchers.ts): the format of
 * number, PIN and currency. */
interface NewVoucher {
  number: string;
  pin?: string | null | undefined;
  amount: number | null | undefined;
  currency?: string | null | undefined;
}

/** The amount is a business rule, not a format: a zero would otherwise create a
 * voucher over nothing. */
function amountRule(raw: number | null | undefined, zeroAllowed = false): number {
  const amount = raw ?? Number.NaN;
  if (!Number.isFinite(amount) || amount > 1_000_000 || (zeroAllowed ? amount < 0 : amount <= 0))
    failDomain('invalid', 'amount_invalid');
  return amount;
}

const checked = (w: NewVoucher, zeroAllowed = false): Checked => ({
  number: w.number,
  pin: w.pin ?? null,
  amount: amountRule(w.amount, zeroAllowed),
  currency: w.currency ?? null,
});

type Raw = { number?: unknown; pin?: unknown; amount?: unknown; currency?: unknown };

/** Only for values the server reads from a PDF itself: input is checked by the contract. */
function checkValues(raw: Raw): ({ ok: true } & Checked) | { ok: false; code: ErrorCode } {
  try {
    return {
      ok: true,
      number: voucherNumber(raw.number == null ? '' : String(raw.number)),
      pin: voucherPin(raw.pin == null ? null : String(raw.pin)),
      // Number('') is 0 and fails the amount check.
      amount: amountRule(Number(raw.amount)),
      currency: voucherCurrency(raw.currency == null ? null : String(raw.currency)),
    };
  } catch (e) {
    if (e instanceof DomainError) return { ok: false, code: e.code };
    throw e;
  }
}

const repo = (k: VoucherContext) => k.vouchers;

export function voucherList(k: VoucherContext, uid: number, order?: 'neueste' | 'aelteste') {
  return repo(k).vouchersOfAccount(uid, order);
}

async function existing(k: VoucherContext, uid: number, id: number): Promise<VoucherRow> {
  return (await repo(k).voucher(uid, id)) ?? failDomain('not_found', 'not_found');
}

/** No row means "already there" — as a success, the user would see nothing happen. */
export async function createVoucher(k: VoucherContext, uid: number, e: NewVoucher): Promise<VoucherRow> {
  return (await repo(k).createVoucher(uid, checked(e))) ?? failDomain('conflict', 'voucher_exists');
}

/** The batch case of a bundle PDF: what already exists gets replaced. */
async function batchCreate(k: VoucherContext, uid: number, found: ParsedVoucher[]) {
  let added = 0,
    updated = 0,
    errors = 0;
  const results: { number: string; action: 'added' | 'updated' | 'error'; error?: string }[] = [];
  for (const g of found) {
    const w = checkValues({ number: g.number, pin: g.pin, amount: g.amount, currency: g.currency });
    if (!w.ok) {
      errors++;
      results.push({ number: String(g.number ?? ''), action: 'error', error: w.code });
      continue;
    }
    const wasNew = await repo(k).replaceVoucher(uid, w);
    if (wasNew) added++;
    else updated++;
    results.push({ number: w.number, action: wasNew ? 'added' : 'updated' });
  }
  return { added, updated, errors, total: found.length, results };
}

/** Row and file together or not at all: the file is created inside the transaction
 * before the COMMIT, and falls away again if anything fails after that. Otherwise
 * a row would be left without a PDF, or an encrypted PDF without a row.
 * @internal only tests read it */
export async function createVoucherWithPdf(
  k: VoucherContext,
  uid: number,
  w: Checked,
  pdf: Buffer,
): Promise<VoucherRow> {
  const written: string[] = [];
  try {
    return await k.transact(async t => {
      const row = (await repo(t).createVoucher(uid, w)) ?? failDomain('conflict', 'voucher_exists');
      // File name from the ID, not from the upload: a name from the client would have
      // to be checked against path components.
      const relPath = `${uid}/${row.id}.pdf`;
      written.push(path.join(VOUCHER_DIR, relPath));
      await writeVoucherPdf(written[0]!, pdf);
      const { size } = await fs.promises.stat(written[0]!);
      await repo(t).rememberVoucherPdf(uid, row.id, relPath, size);
      return { ...row, pdf_path: relPath };
    });
  } catch (e) {
    for (const file of written) await fs.promises.unlink(file).catch(withoutMissingFile('voucher:revert-pdf'));
    throw e;
  }
}

type FromPdf =
  | { kind: 'batch'; report: Awaited<ReturnType<typeof batchCreate>> }
  | { kind: 'created'; row: VoucherRow; parsed: ParsedVoucher };

/** The form fields: how the frontend prefills them after a rejection. */
export const readAs = (g: ParsedVoucher) => ({
  number: g.number,
  pin: g.pin,
  currency: g.currency,
  ...(g.amount == null ? {} : { amount: g.amount }),
});

const NOTHING_READ: ParsedVoucher = { number: null, pin: null, amount: null, currency: null };

/** One path for both apps: typed fields win over what was read. Only from two pages
 * on does it become a batch; with one, the 422 contract of the forms still applies. */
export async function voucherFromPdf(
  k: VoucherContext,
  uid: number,
  pdf: Buffer,
  typed: VoucherChange,
): Promise<FromPdf> {
  const reading = (await inPdfProcess(uid, { kind: 'read', data: pdf })) ?? { kind: 'unreadable' };
  if (reading.kind === 'too_many_pages')
    failDomain('unprocessable', 'pdf_too_many_pages', { pages: reading.pages, max: MAX_PAGES });
  if (reading.kind !== 'read') failDomain('unprocessable', 'pdf_unreadable');
  if (reading.batch.length >= 2) return { kind: 'batch', report: await batchCreate(k, uid, reading.batch) };
  // The media type is a claim by the client: what is checked is the signature, since
  // the file goes out later as application/pdf.
  if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') failDomain('unprocessable', 'pdf_unreadable');
  const read = typeof reading.single === 'object' ? reading.single : NOTHING_READ;
  const raw = {
    number: typed.number ?? read.number,
    pin: typed.pin ?? read.pin,
    amount: typed.amount ?? read.amount,
    currency: typed.currency ?? read.currency,
  };
  const w = checkValues(raw);
  if (w.ok) return { kind: 'created', row: await createVoucherWithPdf(k, uid, w, pdf), parsed: read };
  // 422: the request was fine, only the PDF did not give up everything; `gelesen` prefills the fields.
  throw new DomainError('unprocessable', rejection(reading.single === 'error', typed, read, w.code), undefined, {
    parsed: readAs(read),
  });
}

/** Three rejections, because the user has to do something different for each. */
function rejection(unreadable: boolean, typed: VoucherChange, read: typeof NOTHING_READ, code: ErrorCode): ErrorCode {
  if (unreadable) return 'pdf_unreadable';
  const nothingTyped = !typed.number && !typed.pin && !typed.amount;
  const nothingRead = read.number == null && read.amount == null;
  return nothingRead && nothingTyped ? 'no_voucher_in_pdf' : code;
}

interface VoucherChange {
  number?: string | undefined;
  pin?: string | null | undefined;
  amount?: number | null | undefined;
  currency?: string | null | undefined;
}

/** Read, merge, write under the row lock: two simultaneous changes to different
 * fields would otherwise lose one. What does not come along, or comes back
 * masked, stays as it was: the form only knows the mask. */
export function changeVoucher(k: VoucherContext, uid: number, id: number, e: VoucherChange): Promise<VoucherRow> {
  return k
    .transact(async t => {
      const old = (await repo(t).lockedVoucher(uid, id)) ?? failDomain('not_found', 'not_found');
      const mask = masked(old);
      const w = checked(
        {
          number: e.number === undefined || e.number === mask.number ? old.number : e.number,
          pin: e.pin === PIN_MASK ? old.pin : e.pin === '' ? null : (e.pin ?? old.pin),
          amount: e.amount ?? Number(old.amount),
          currency: e.currency === '' ? null : (e.currency ?? old.currency),
        },
        e.amount === undefined,
      );
      return (await repo(t).changeVoucher(uid, id, w)) ?? failDomain('not_found', 'not_found');
    })
    .catch(asDuplicate('voucher_exists'));
}

/** How long a deleted voucher can be restored; the hourly cleanup removes it afterwards. */
const RESTORE_DAYS = 7;
const restoreWindowStart = (k: VoucherContext) => k.clock.now() - RESTORE_DAYS * 86_400_000;

/** Marks only: row and PDF stay for the undo (restoreVoucher) until the cleanup. */
export async function deleteVoucher(k: VoucherContext, uid: number, id: number): Promise<void> {
  if (!(await repo(k).markDeleted(uid, id, k.clock.now()))) failDomain('not_found', 'not_found');
}

/** The same number entered again in the meantime wins: restoring would make it twice. */
export async function restoreVoucher(k: VoucherContext, uid: number, id: number): Promise<VoucherRow> {
  return (
    (await repo(k).restore(uid, id, restoreWindowStart(k)).catch(asDuplicate('voucher_exists'))) ??
    failDomain('not_found', 'not_found')
  );
}

/** Row first, then the file: better an orphaned file than a row pointing nowhere. */
export async function purgeDeletedVouchers(k: VoucherContext): Promise<number> {
  const rows = await repo(k).purgeDeleted(restoreWindowStart(k));
  for (const row of rows) {
    const file = row.pdf_path ? voucherFile(row.user_id, row.pdf_path) : null;
    if (file) await fs.promises.unlink(file).catch(withoutMissingFile('voucher:delete-pdf'));
  }
  return rows.length;
}

const MEASURE_BATCH = 200;

/** Rows from before migration 0252 carry no size yet; a missing file counts 0, so it is not asked again.
 * Runs in the hourly cleanup until every row is measured. @returns how many rows were measured */
export async function measurePdfs(k: VoucherContext): Promise<number> {
  let n = 0;
  for (let rows = await repo(k).unmeasuredPdfs(MEASURE_BATCH); rows.length; ) {
    for (const row of rows) {
      const file = voucherFile(row.user_id, row.pdf_path);
      const stat = file ? await fs.promises.stat(file).catch(withoutMissingFile('voucher:measure', null)) : null;
      // A row this frame may not write would come back forever.
      if (!(await repo(k).setPdfBytes(row.id, stat?.size ?? 0)).changes) return n;
      n++;
    }
    rows = await repo(k).unmeasuredPdfs(MEASURE_BATCH);
  }
  return n;
}

export async function voucherPlaintext(k: VoucherContext, uid: number, id: number): Promise<VoucherRow> {
  const row = await existing(k, uid, id);
  await k.accountAdmin.rememberAdminAction(uid, uid, 'voucher_plaintext', masked(row).number);
  return row;
}

/** The PDFs carry number and PIN: log first, then a ticket for exactly one fetch. Without
 * `id` the ticket is for the export of all cards (as pdfTicket in the app). */
export async function releasePdf(k: VoucherContext, uid: number, id: number | null): Promise<string> {
  if (id === null) {
    const n = (await voucherList(k, uid)).length;
    if (!n) failDomain('not_found', 'no_vouchers');
    await k.accountAdmin.rememberAdminAction(uid, uid, 'voucher_export', `${n}`);
    return issueTicket(k, uid, 'export');
  }
  // Every voucher has a PDF: without an original, voucherPdf() fills the LEGO template.
  const row = await existing(k, uid, id);
  await k.accountAdmin.rememberAdminAction(uid, uid, 'voucher_pdf', masked(row).number);
  return issueTicket(k, uid, String(id));
}

export async function voucherPdf(k: VoucherContext, uid: number, id: number): Promise<Buffer> {
  const row = await existing(k, uid, id);
  const file = row.pdf_path ? voucherFile(uid, row.pdf_path) : null;
  const pdf = file ? await readVoucherPdf(file).catch(withoutMissingFile('voucher:read-pdf', null)) : null;
  // Without an original (or with a lost one) the voucher is still downloadable, in LEGO's layout.
  return pdf ?? fillTemplate({ number: row.number, pin: row.pin, amount: Number(row.amount), currency: row.currency });
}

/** Cards in one export: a drawn one brings 200 KB of template, and more would reach the memory limit. */
const EXPORT_MAX_VOUCHERS = 300;

/** A missing file does not abort the export, otherwise it would take every other voucher with it; an
 * original beyond the size limit is drawn like a card without one. */
export async function exportVouchers(k: VoucherContext, uid: number) {
  const rows = await voucherList(k, uid, 'aelteste');
  if (!rows.length) failDomain('not_found', 'no_vouchers');
  if (rows.length > EXPORT_MAX_VOUCHERS) failDomain('too_large', 'request_too_large');
  const vouchers: ExportVoucher[] = [];
  let bytes = 0;
  for (const row of rows) {
    const pdf =
      row.pdf_path && bytes < EXPORT_MAX_BYTES ? await readVoucherPdfOrNothing(voucherFile(uid, row.pdf_path)) : null;
    bytes += pdf?.length ?? 0;
    vouchers.push({
      id: row.id,
      number: row.number,
      pin: row.pin,
      amount: Number(row.amount),
      currency: row.currency,
      pdf,
    });
  }
  return (await inPdfProcess(uid, { kind: 'export', vouchers })) ?? failDomain('unprocessable', 'pdf_unreadable');
}

export type BalanceResult =
  | ({ kind: 'locked' } & Locked)
  | { kind: 'balance'; row: VoucherRow; displayed: string | null; currencyChanged: boolean; removed: boolean };

/** The account's switch "remove empty vouchers"; off unless set. */
const REMOVE_EMPTY_SETTING = 'remove_empty_vouchers';

/** Only a balance LEGO actually reported as exactly zero: a failed lookup never
 * reaches here, and the soft delete keeps the card restorable like a manual one. */
async function removeIfEmpty(k: VoucherContext, uid: number, id: number, amount: number): Promise<boolean> {
  if (amount !== 0 || (await k.settings.userValue(uid, REMOVE_EMPTY_SETTING, '0')) !== '1') return false;
  return repo(k).markDeleted(uid, id, k.clock.now());
}

/** PIN and country are checked before the throttle, so a call that cannot succeed does not use the one
 * slot per 30 seconds. The country is the installation's: a card only works in its country's shop. */
export async function checkBalance(k: VoucherContext, uid: number, id: number): Promise<BalanceResult> {
  if (!(await k.externalSources.balanceLookupOn())) failDomain('invalid', 'balance_lookup_off');
  const old = await existing(k, uid, id);
  if (!old.pin) failDomain('invalid', 'balance_pin_missing');
  const country = String(
    (await k.settings.globalSetting('voucher_country')) ||
      countryForCurrency(await k.settings.userValue(uid, 'currency', DEFAULT_CURRENCY)),
  );
  if (!countryAllowed(country)) failDomain('invalid', 'balance_country_invalid');
  const result = await checkBalanceThrottled(k, uid, old.number, old.pin, { locale: country });
  if (result.kind === 'locked') return result;
  const g = result.balance;
  // The other side's currency wins; a useless value would otherwise ruin the list's total.
  const currency = /^[A-Z]{3}$/.test(g.currency) ? g.currency : old.currency;
  const row = (await repo(k).rememberBalance(uid, id, g.amount, currency)) ?? failDomain('not_found', 'not_found');
  const removed = await removeIfEmpty(k, uid, id, g.amount);
  return { kind: 'balance', row, displayed: g.formatted, currencyChanged: currency !== old.currency, removed };
}
