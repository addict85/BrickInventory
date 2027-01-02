/** The price run fetches the market prices anyway; the only missing step here was
 * to compare a threshold against them. An alert belongs to ONE account. */
import { reportError, publicError, speaking } from '../infra/error';
import { errorText, failDomain } from '../infra/errorTexts';
import type { MailServices } from '../mail';
import { csvChunks, csvRowsFromRequest, csvFirst } from '../contract/csvFormat';
import { amountForCsv, amountReader, csvCondition, type AmountReader } from '../contract/csvValues';
import { normalizeSetNumber, possibleSetNumber } from '../contract/setNumber';
import * as repo from './repository/priceAlerts';
import type { ImportJournal } from '../infra/importJournal';
import { z } from 'zod';
import type { FinancesContext } from './context';

/** Which sets the account's household holds: an alert row says whether it is owned. */
async function owned(k: FinancesContext, userId: number) {
  return k.holdings.ownedSetNumbers(await k.household.scopeIds(userId));
}

type Direction = 'below' | 'above';

export interface PriceAlert {
  set_number: string;
  condition: string;
  direction: Direction;
  threshold: number;
  currency_code: string;
  triggered: boolean;
  last_triggered_at: string | null;
  last_price: number | null;
  /** The detail view depends on this. */
  owns: boolean;
}

const STATES = new Set(['N', 'U']);

/** The row as read (db/rows.ts); a CHECK keeps `direction` to two values, the point in time
 * goes out as ISO text as in JSON. */
function asAlert<Z extends repo.AlertRow>(row: Z): Omit<Z, 'direction' | 'last_triggered_at'> & PriceAlert {
  return {
    ...row,
    direction: row.direction as Direction,
    last_triggered_at: row.last_triggered_at?.toISOString() ?? null,
  };
}

export interface AlertInput {
  direction: string;
  threshold: number | string | null | undefined;
  condition?: string | undefined;
}

/** Exports before API v2 wrote the direction in German.
 * compat: import-old-export-names */
const csvDirection = (raw: string | undefined) => {
  const r = (raw ?? '').trim().toLowerCase();
  return r === 'unter' ? 'below' : r === 'ueber' ? 'above' : r;
};

function checkInput(direction: string, threshold: AlertInput['threshold'], condition: string | undefined) {
  const r = String(direction ?? '');
  if (r !== 'below' && r !== 'above') failDomain('invalid', 'alert_direction_invalid');
  const s = Number(threshold);
  // Number.isFinite also catches NaN from an empty input; `> 0` alone
  // would report two different errors the same way.
  if (!Number.isFinite(s) || s <= 0) failDomain('invalid', 'alert_threshold_invalid');
  const c = (condition ?? 'N').toUpperCase();
  if (!STATES.has(c)) failDomain('invalid', 'alert_condition_invalid');
  return { direction: r as Direction, threshold: s, condition: c };
}

/** At most ONE alert per set and condition (primary key). */
export async function setAlert(
  k: FinancesContext,
  userId: number,
  setNumber: string,
  currency: string,
  input: AlertInput,
): Promise<PriceAlert> {
  const { direction, threshold, condition } = checkInput(input.direction, input.threshold, input.condition);
  await repo.writeAlert(k.db, userId, setNumber, condition, direction, threshold, currency);
  const alerts = await alertsFor(k, userId, setNumber);
  return alerts.find(a => a.condition === condition)!;
}

/** The alert moves along with a reservation into the other account (src/wanted). */
export async function transferAlert(
  k: FinancesContext,
  toId: number,
  ofId: number,
  setNumber: string,
  condition: string,
): Promise<void> {
  await repo.transferAlert(k.db, toId, ofId, setNumber, condition);
}

/** What an import overwrites and its undo writes back: the alert as the account had set it, flags included. */
const AlertState = z.object({
  direction: z.enum(['below', 'above']),
  threshold: z.number().positive(),
  currency_code: z.string().regex(/^[A-Z]{3}$/),
  triggered: z.boolean(),
  last_triggered_at: z.string().nullable(),
  last_price: z.number().nullable(),
});
export type AlertState = z.infer<typeof AlertState>;

function alertState(a: PriceAlert): AlertState {
  return {
    direction: a.direction,
    threshold: Number(a.threshold),
    currency_code: a.currency_code,
    triggered: a.triggered,
    last_triggered_at: a.last_triggered_at,
    last_price: a.last_price === null ? null : Number(a.last_price),
  };
}

/** Undo of an import that overwrote the alert. A state that does not parse is not written back. */
export async function restoreAlert(
  k: FinancesContext,
  userId: number,
  setNumber: string,
  condition: string,
  state: unknown,
): Promise<boolean> {
  const p = AlertState.safeParse(state);
  if (!p.success) return false;
  await repo.restoreAlert(k.db, userId, setNumber, condition, p.data);
  return true;
}

/** No error if there was none — the wish is fulfilled. */
export async function deleteAlert(k: FinancesContext, userId: number, setNumber: string, condition: string) {
  const c = String(condition ?? 'N').toUpperCase();
  const r = await repo.removeAlert(k.db, userId, setNumber, c);
  return r.changes ?? 0;
}

export async function alertsFor(k: FinancesContext, userId: number, setNumber: string): Promise<PriceAlert[]> {
  // No catch: an empty list would mean "no alert", and setAlert() would deliver nothing.
  const rows = await repo.alertsForSet(k.db, userId, setNumber, await owned(k, userId));
  return rows.map(asAlert);
}

/** So that alerts can be found without knowing the set. */
export interface AlertWithName extends PriceAlert {
  name: string | null;
  set_img_url: string | null;
  /** The same order as in the finances, otherwise the overview would show a
   * different picture than the gallery next to it. */
  image_local: string | null;
  image_url: string | null;
  // Clickable only with the set in scope, otherwise the click would end in an error.
  owns: boolean;
}

export async function allAlerts(k: FinancesContext, userId: number): Promise<AlertWithName[]> {
  // The scope only asks whether the set is visible; the alert stays with the
  // own account.
  const scope = await k.household.scopeIds(userId);
  return (await repo.alertsInScope(k.db, userId, await k.holdings.ownedSetNumbers(scope))).map(asAlert);
}

/** The app asks instead of the server pushing: push would go via third-party servers. */
export async function triggeredSince(k: FinancesContext, userId: number, since: Date | string | null | undefined) {
  // The database's time: Postgres stores micro-, JavaScript only
  // milliseconds; with the JS clock a notification would come twice.
  const nowRow = await repo.databaseNow(k.db);
  const now = nowRow?.now ?? k.clock.date();

  // `instanceof Date` FIRST: String(date) loses the milliseconds, and a
  // notification from the same second would come a second time.
  const mark =
    since instanceof Date
      ? since
      : since === undefined || since === null || String(since).trim() === ''
        ? null
        : new Date(String(since));
  // Unreadable like missing, NOT "since the beginning of time": a typo must not trigger a flood.
  if (!mark || Number.isNaN(mark.getTime())) return { alerts: [], now: now };

  // No catch: the app would otherwise advance its marker and lose the notifications in between.
  const rows = await repo.alertsOfAccount(k.db, userId, mark, await owned(k, userId));
  return { alerts: rows.map(asAlert), now: now };
}

/** A function of its own: the only place where "below" and "above" mean
 * something — and where a sign error arises. That way it is testable. */
export function crosses(direction: Direction, price: number, threshold: number): boolean {
  return direction === 'below' ? price < threshold : price > threshold;
}

/** The transition is reported, not the state. Sending is a parameter, so a test replaces it
 * without patching the module. */
export type AlertMail = Pick<MailServices, 'buildAlertMail' | 'sendMail'>;

export function checkSet(k: FinancesContext, setNumber: string, post: AlertMail): Promise<number> {
  return checkSets(k, [setNumber], post);
}

/** @returns whether a mail went out. */
async function reportCrossing(k: FinancesContext, post: AlertMail, a: ActiveAlert, price: number): Promise<boolean> {
  const mailed = a.email ? await mailAlert(k, post, a, price) : null;
  // Not sent: do NOT set the flag — try again on the next run.
  if (mailed === false) return false;
  await repo
    .markTriggered(k.db, a.user_id, a.set_number, a.condition, price)
    // Unset, the next run reports the same threshold once more — annoying, but better than silent.
    .catch(e => reportError('price-alert:set-flag', e));
  return mailed === true;
}

async function mailAlert(k: FinancesContext, post: AlertMail, a: ActiveAlert, price: number): Promise<boolean> {
  try {
    await send(k, post, a, price, a.threshold);
    return true;
  } catch (e) {
    reportError('price-alert:send', e);
    return false;
  }
}

/** All sets of a price run at once: one query reads alerts, prices and names, one statement clears the
 * flags of prices that went back. Only setting a flag stays per alert, after its mail went out. */
export async function checkSets(k: FinancesContext, setNumbers: string[], post: AlertMail): Promise<number> {
  if (!setNumbers.length) return 0;
  const alerts = await repo.allActiveAlerts(k.db, setNumbers);
  let sent = 0;
  const back: ActiveAlert[] = [];
  for (const a of alerts) {
    const price = a.market_price;
    // No price in THIS currency: the alert stays, and so does the flag.
    if (price == null || !(price > 0)) continue;

    const now = crosses(a.direction as Direction, price, a.threshold);

    if (!now) {
      // Back to the other side — the next transition reports again.
      if (a.triggered) back.push(a);
      continue;
    }
    if (a.triggered) continue; // already reported, nothing new
    if (await reportCrossing(k, post, a, price)) sent++;
  }
  await repo.resetAlerts(k.db, back).catch(e => reportError('price-alert:clear-flag', e));
  return sent;
}

/** Separate, so that checkSet() decides on the WHEN, not on the HOW. */
type ActiveAlert = Awaited<ReturnType<typeof repo.allActiveAlerts>>[number];
async function send(k: FinancesContext, post: AlertMail, a: ActiveAlert, price: number, threshold: number) {
  // The alert goes out even without a name; the mail then only names the set number.
  const mail = await post.buildAlertMail({
    username: a.username,
    lang: a.language ?? (await k.settings.accountLanguage(a.user_id)),
    setNumber: a.set_number,
    setName: a.set_name ?? null,
    condition: a.condition,
    direction: a.direction as Direction,
    threshold,
    price,
    currency: a.currency_code,
  });
  await post.sendMail({ to: a.email!, ...mail });
}

/** A file of its own instead of columns in sets.csv: an alert does not require owning the set. */
export function priceAlertsCsvChunks(k: FinancesContext, uid: number) {
  return csvChunks(
    ['set_number', 'condition', 'direction', 'threshold', 'currency_code'],
    repo.alertsCsvBatches(k.db, uid),
    // Number(): otherwise "200.0000" would appear in the export.
    r => ({ ...r, threshold: amountForCsv(r.threshold) }),
  );
}

const thresholdOf = (row: Record<string, string>) => csvFirst(row, 'threshold', 'schwelle', 'Schwelle');

function alertFromRow(row: Record<string, string>, amount: AmountReader) {
  // Both the new English header and an older export's German one are accepted on import.
  return checkInput(
    csvDirection(csvFirst(row, 'direction', 'richtung', 'Richtung')),
    amount(thresholdOf(row)) ?? '',
    csvCondition(csvFirst(row, 'condition', 'zustand', 'Zustand')) ?? 'N',
  );
}

type AlertFile = {
  amount: AmountReader;
  checkLength: (row: Record<string, string>) => void;
  reader: ReturnType<typeof speaking>;
};

async function importAlertRow(
  k: FinancesContext,
  into: { uid: number; currency: string; journal: ImportJournal | undefined } & AlertFile,
  row: Record<string, string>,
  sn: string,
): Promise<Record<string, unknown>> {
  const { uid, currency, journal, amount, checkLength, reader } = into;
  // Ask before writing: writeAlert() creates or changes without saying so.
  const already = await alertsFor(k, uid, sn);
  const fileCurrency = String(row.currency_code || row.currency || '')
    .trim()
    .toUpperCase();
  const divergent = fileCurrency !== '' && fileCurrency !== currency.toUpperCase();
  try {
    checkLength(row);
    if (!possibleSetNumber(sn)) failDomain('invalid', 'set_number_invalid');
    const alert = alertFromRow(row, amount);
    const before = already.find(a => a.condition === alert.condition);
    await k.transact(async t => {
      await repo.writeAlert(t.db, uid, sn, alert.condition, alert.direction, alert.threshold, currency);
      if (journal)
        await journal(t.db, {
          owner: uid,
          item: { set_number: sn, condition: alert.condition },
          created: !before,
          previous: before ? alertState(before) : null,
        });
    });
    return {
      set_number: sn,
      condition: alert.condition,
      action: before ? 'updated' : 'added',
      ...(divergent ? { currency_adjusted: true, file_currency: fileCurrency, account_currency: currency } : {}),
    };
  } catch (e) {
    return { set_number: sn, action: 'error', error: publicError(e, 'alerts-csv:row', reader).error };
  }
}

/** Thresholds apply in the account currency; another one in the file is
 * named instead of silently converted — there are no rates. */
export async function alertsFromCsv(
  k: FinancesContext,
  uid: number,
  currency: string,
  text: string,
  journal?: ImportJournal,
) {
  const { records, cleaned, skipped, hint, checkLength } = await csvRowsFromRequest(text, 'alerts');
  // The import runs as a job without a request: its texts speak the account's language.
  const language = await k.settings.accountLanguage(uid);
  const into = {
    uid,
    currency,
    journal,
    checkLength,
    amount: amountReader(cleaned.map(thresholdOf)),
    reader: speaking(language),
  };
  const results: Array<Record<string, unknown>> = [];
  for (const row of cleaned) {
    const raw = String(csvFirst(row, 'set_number', 'Setnummer', 'set_num') || Object.values(row)[0] || '').trim();
    if (raw) results.push(await importAlertRow(k, into, row, normalizeSetNumber(raw)));
  }
  const count = (action: string) => results.filter(r => r.action === action).length;
  const foreignCurrency = results.filter(r => r.currency_adjusted).length;
  return {
    added: count('added'),
    updated: count('updated'),
    errors: count('error'),
    total: records.length,
    results,
    skipped: skipped.length || undefined,
    skipped_hint: hint(language),
    ...(foreignCurrency
      ? {
          currency_note: errorText('alerts_currency_moved', language, { count: foreignCurrency, currency }),
        }
      : {}),
  };
}
