import type { DbInterface } from '../../../db/database';
import { cursorBatches } from '../../../db/cursor';
import { marketPriceSql } from '../readPort';
import type { Columns, Tables } from '../../../db/rows';
import { rbSetsTable, setCatalogTable } from '../../catalog/readPort';
import { usersTable } from '../../account/readPort';
import { userSettingsTable } from '../../settings/readPort';
import { accountAddressContext, unseal } from '../../infra/personalData';

/** An alert as overview and detail read it; `owns` from OWNS (is the set in the viewer's scope). */
export type AlarmRow = Columns<
  'price_alerts',
  | 'set_number'
  | 'condition'
  | 'direction'
  | 'threshold'
  | 'currency_code'
  | 'triggered'
  | 'last_triggered_at'
  | 'last_price'
> & { owns: boolean };

/** The app makes the row clickable based on this; $3 is the scope. */
/** If the target already has an alert (e.g. on an owned set), its own applies;
 * otherwise the primary key would abort moving it together with the wishlist item. */
export async function transferAlarm(db: DbInterface, toId: number, ofId: number, sn: string, c: string) {
  await db.run(
    `UPDATE price_alerts SET user_id=$1 WHERE user_id=$2 AND set_number=$3 AND condition=$4
                   AND NOT EXISTS (SELECT 1 FROM price_alerts z WHERE z.user_id=$1 AND z.set_number=$3 AND z.condition=$4)`,
    [toId, ofId, sn, c],
  );
  return db.run('DELETE FROM price_alerts WHERE user_id=$1 AND set_number=$2 AND condition=$3', [ofId, sn, c]);
}

/** `$3` is the list of set numbers the scope holds (HoldingsReadModel.ownedSetNumbers). */
const OWNS = '(a.set_number = ANY($3::text[])) AS owns';

export function writeAlarm(
  db: DbInterface,
  userId: number,
  setNumber: string,
  condition: string,
  direction: 'below' | 'above',
  threshold: number,
  currency: string,
) {
  return db.run(
    `INSERT INTO price_alerts (user_id, set_number, condition, direction, threshold, currency_code)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (user_id, set_number, condition) DO UPDATE
        SET direction = $4, threshold = $5, currency_code = $6,
            triggered = FALSE`,
    [userId, setNumber, condition, direction, threshold, currency],
  );
}

/** The whole row as it was before an import overwrote it. */
export function restoreAlarm(
  db: DbInterface,
  userId: number,
  setNumber: string,
  condition: string,
  a: {
    direction: string;
    threshold: number;
    currency_code: string;
    triggered: boolean;
    last_triggered_at: string | null;
    last_price: number | null;
  },
) {
  return db.run(
    `INSERT INTO price_alerts (user_id, set_number, condition, direction, threshold, currency_code,
                               triggered, last_triggered_at, last_price)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (user_id, set_number, condition) DO UPDATE
        SET direction = $4, threshold = $5, currency_code = $6,
            triggered = $7, last_triggered_at = $8, last_price = $9`,
    [
      userId,
      setNumber,
      condition,
      a.direction,
      a.threshold,
      a.currency_code,
      a.triggered,
      a.last_triggered_at,
      a.last_price,
    ],
  );
}

export function removeAlarm(db: DbInterface, userId: number, setNumber: string, c: string) {
  return db.run('DELETE FROM price_alerts WHERE user_id=$1 AND set_number=$2 AND condition=$3', [userId, setNumber, c]);
}

export function alertsForSet(db: DbInterface, userId: number, setNumber: string, owned: string[]) {
  return db.all<AlarmRow>(
    `SELECT set_number, condition, direction, threshold, currency_code,
            triggered, last_triggered_at, last_price, ${OWNS}
       FROM price_alerts a WHERE user_id=$1 AND set_number=$2 ORDER BY condition`,
    [userId, setNumber, owned],
  );
}

export function alertsInScope(db: DbInterface, userId: number, owned: string[]) {
  return db.all<
    AlarmRow & Columns<'rb_sets', 'name' | 'set_img_url'> & Columns<'set_catalog', 'image_local' | 'image_url'>
  >(
    `SELECT DISTINCT ON (a.set_number, a.condition)
            a.set_number, a.condition, a.direction, a.threshold, a.currency_code,
            a.triggered, a.last_triggered_at, a.last_price,
            rb.name, rb.set_img_url, c.image_local, c.image_url,
            (a.set_number = ANY($2::text[])) AS owns
       FROM price_alerts a
       LEFT JOIN ${rbSetsTable()} rb ON rb.set_num = a.set_number
       LEFT JOIN ${setCatalogTable()} c ON c.set_number = a.set_number
      WHERE a.user_id = $1
      ORDER BY a.set_number, a.condition, c.image_local NULLS LAST`,
    [userId, owned],
  );
}

export function databaseNow(db: DbInterface) {
  return db.get<{ now: Date }>('SELECT NOW() AS now');
}

export function alertsOfAccount(db: DbInterface, userId: number, mark: Date, owned: string[]) {
  return db.all<AlarmRow>(
    `SELECT set_number, condition, direction, threshold, currency_code,
            triggered, last_triggered_at, last_price, ${OWNS}
       FROM price_alerts a
      WHERE user_id = $1 AND triggered = TRUE
        -- The column is truncated too: older rows still carry microseconds and
        -- would otherwise compare as later than the millisecond mark.
        AND last_triggered_at IS NOT NULL AND date_trunc('milliseconds', last_triggered_at) > $2
      ORDER BY last_triggered_at`,
    [userId, mark, owned],
  );
}

/** Every alert on these sets with what the check needs: the market price in the alert's currency and
 * the set's name for the mail, in one query instead of one per alert. The address leaves opened: the
 * mail goes to the plaintext, the row holds it sealed (personalData.ts). */
export async function allActiveAlerts(db: DbInterface, setNumbers: string[]) {
  const rows = await db.all<
    Columns<
      'price_alerts',
      'user_id' | 'set_number' | 'condition' | 'direction' | 'threshold' | 'currency_code' | 'triggered'
    > &
      Columns<'users', 'email' | 'username'> & {
        /** Null: the account chose none. */
        language: Tables['user_settings']['value'] | null;
        market_price: number | null;
        set_name: string | null;
      }
  >(
    `SELECT a.user_id, a.set_number, a.condition, a.direction, a.threshold,
            a.currency_code, a.triggered, u.email, u.username,
            us.value AS language,
            ${marketPriceSql('pc')} AS market_price, rb.name AS set_name
       FROM price_alerts a
       JOIN ${usersTable()} u ON u.id = a.user_id
       LEFT JOIN ${userSettingsTable()} us ON us.user_id = a.user_id AND us.key = 'language'
       LEFT JOIN price_cache pc ON pc.set_number = a.set_number AND pc.condition = a.condition
                               AND pc.currency_code = a.currency_code
       LEFT JOIN ${rbSetsTable()} rb ON rb.set_num = a.set_number
      WHERE a.set_number = ANY($1)
      ORDER BY a.set_number, a.user_id, a.condition`,
    [setNumbers],
  );
  return rows.map(r => ({ ...r, email: unseal(r.email, accountAddressContext(r.user_id)) }));
}

/** The alerts whose price went back to the other side, in one statement. */
export function setAlarmsBack(db: DbInterface, alerts: { user_id: number; set_number: string; condition: string }[]) {
  if (!alerts.length) return Promise.resolve({ changes: 0 });
  return db.run(
    `UPDATE price_alerts a SET triggered = FALSE
       FROM unnest($1::int[], $2::text[], $3::text[]) AS back(user_id, set_number, condition)
      WHERE a.user_id = back.user_id AND a.set_number = back.set_number AND a.condition = back.condition`,
    [alerts.map(x => x.user_id), alerts.map(x => x.set_number), alerts.map(x => x.condition)],
  );
}

export function resolveAlarmFrom(
  db: DbInterface,
  user_id: number,
  set_number: string,
  condition: string,
  price: number,
) {
  return db.run(
    `UPDATE price_alerts SET triggered = TRUE, last_triggered_at = NOW(), last_price = $4
        WHERE user_id=$1 AND set_number=$2 AND condition=$3`,
    [user_id, set_number, condition, price],
  );
}

/** In batches through a cursor: inside a transaction. */
export function alertsCsvBatches(db: DbInterface, uid: number) {
  return cursorBatches<{
    set_number: string;
    condition: string;
    direction: string;
    threshold: number | string;
    currency_code: string;
  }>(
    db,
    `SELECT set_number, condition, direction, threshold, currency_code
       FROM price_alerts
      WHERE user_id = $1
      ORDER BY set_number, condition`,
    [uid],
  );
}
