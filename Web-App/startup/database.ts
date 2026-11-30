import type { Db } from '../db/database';
import { oldKey, dataKey } from '../src/infra/secret';
import { config } from '../src/infra/config';
import type { Services } from './wiring';
import { log } from '../src/infra/log';

/** A superuser reaches COPY … PROGRAM and every database of the server: in
 * production (even without NODE_ENV) a startup prohibition, unless DB_SUPERUSER_ALLOWED=1 (UPGRADE.md). */
export async function warnAtSuperuser(db: Db): Promise<boolean> {
  if (!config().operation || !(await db.asSuperuserConnected())) return false;
  if (!config().dbSuperuserAllowed) {
    log.error(
      '❌ [database] The app connects as superuser — start refused. Own role: UPGRADE.md#eigene-datenbankrolle; ' +
        'whoever runs it like this on purpose sets DB_SUPERUSER_ALLOWED=1 (UPGRADE.md#superuser-ausnahme).',
    );
    process.exit(1);
  }
  log.warn(
    '⚠️  [database] The app connects as superuser (DB_SUPERUSER_ALLOWED=1). Own role: UPGRADE.md#eigene-datenbankrolle.',
  );
  return true;
}

/** Die Eigentümerin der Tabellen (so wie jede Rolle mit BYPASSRLS) hebt den Zeilenschutz
 * auf, ganz ohne app.konto — das war bisher die stillschweigende Folge der Kurzform
 * "eine Rolle, der die Tabellen gehören: nichts zu tun" (UPGRADE.md). Dieselbe
 * Ausnahme wie beim Superuser: wer es bewusst so betreibt, setzt DB_SUPERUSER_ALLOWED=1. */
export async function warnAtRowSecurityBypass(db: Db): Promise<boolean> {
  if (!config().operation || (await db.asSuperuserConnected()) || !(await db.escapesRowSecurity())) return false;
  if (!config().dbSuperuserAllowed) {
    log.error(
      '❌ [database] The runtime role owns the tables or has BYPASSRLS and so escapes row security — ' +
        'start refused. Own role: UPGRADE.md#eigene-datenbankrolle; whoever runs it like this on purpose ' +
        'sets DB_SUPERUSER_ALLOWED=1 (UPGRADE.md#superuser-ausnahme).',
    );
    process.exit(1);
  }
  log.warn(
    '⚠️  [database] The runtime role escapes row security (DB_SUPERUSER_ALLOWED=1). Own role: UPGRADE.md#eigene-datenbankrolle.',
  );
  return true;
}

/** The marker in the run state. A restored older backup does not bring it
 * along; then the conversion runs again on the next start. */
export const LEGACY_STOCK_BRAND = 'altbestand_v2';

/** Once per database, before the first request and without a way out: entschluessele()
 * only reads v2, and a voucher row without nummer_suche would escape the
 * duplicate check. @returns null if the marker is already set */
export async function legacyStockUpgrade(d: Services): Promise<{ rekeyed: number; prints: number } | null> {
  if (await d.jobQueue.readState(LEGACY_STOCK_BRAND)) return null;
  const n =
    (await d.vouchers.reencrypt()) +
    (await d.factors.encryptLegacySecrets()) +
    (await d.idempotency.reencryptResponses());
  if (n) log.info(`[secret] ${n} secrets re-encrypted to v2 (with context)`);
  const previous = await d.idempotency.deleteOldFingerprints();
  if (previous) log.info(`[idempotency] ${previous} entries with the old fingerprint (SHA-256 of the body) deleted`);
  await d.jobQueue.setState(LEGACY_STOCK_BRAND, new Date().toISOString());
  return { rekeyed: n, prints: previous };
}

/** If the previous key is available (DATA_KEY_ALT_FILE), every start rewrites
 * everything only it opens with the new one. Concurrently running processes
 * do not disturb each other: every row is only replaced if it is unchanged. */
export async function keySwitch(d: Services): Promise<number | null> {
  if (!oldKey()) return null;
  const n = (await d.factors.encryptLegacySecrets({ all: true })) + (await d.vouchers.reencrypt({ all: true }));
  // Responses and fingerprints apply for 24 hours and depend on the key; recomputing is not worth it.
  await d.idempotency.forgetAll();
  log.info(
    `[secret] key rotation: ${n} values written with the new key. The previous one ` +
      '(DATA_KEY_ALT_FILE) can go once every account with a second factor has new recovery codes (UPGRADE.md).',
  );
  return n;
}

/** The web process alone must not touch vouchers (web system role): it waits
 * until the jobs service has converted the legacy data, instead of reading old rows. */
export async function waitOnLegacyStock(d: Services, tick = 2000): Promise<void> {
  for (let n = 0; !(await d.jobQueue.readState(LEGACY_STOCK_BRAND)); n++) {
    if (n % 15 === 0) log.info('[secret] waiting until the jobs service has moved the secrets to v2');
    await new Promise(r => setTimeout(r, tick));
  }
}

/**
 * Schema and migrations, then the image helper services — in EVERY
 * worker process, because they are process-local (state in memory, tick of the
 * buffer). Here and not in db/: the database layer knows no jobs.
 * Re-encryption only with `jobs`: only its system role reaches the vouchers.
 */
export async function prepareDatabaseBefore(db: Db, d: Services, o: { jobs?: boolean } = {}): Promise<void> {
  // At startup instead of at the first encryption: a wrong or old
  // location of the key should appear in the startup log.
  dataKey();
  await warnAtSuperuser(db);
  await warnAtRowSecurityBypass(db);
  await db.initSchemaOnce();
  // Otherwise jobs, admin and login would silently see no row of the account tables.
  if (!(await db.systemFrameActs()))
    throw new Error(
      'Die Rolle für Arbeit über Kontogrenzen unterliegt dem Zeilenschutz: PGSYSTEM_USER und ' +
        'PGSYSTEM_PASSWORD(_FILE) auf die Systemrolle setzen (postgres/app-role.sh, UPGRADE.md#systemrolle).',
    );
  if (o.jobs === false) await waitOnLegacyStock(d);
  else {
    await legacyStockUpgrade(d);
    await keySwitch(d);
  }
  await d.images.startNone();
  await d.images.startImageDemand();
}
