import type { Db } from '../db/database';
import { SchemaNewerThanCode } from '../db/migrate';
import { oldKey, dataKey, DataKeyInDataFolder } from '../src/infra/secret';
import { config } from '../src/infra/config';
import type { Services } from './wiring';
import { log } from '../src/infra/log';

/** The schema, then the values its triggers read: the settings area owns them, the database layer
 * knows no areas. Every process that migrates or checks the schema goes through here. */
export async function schemaReady(db: Db, d: Pick<Services, 'settings'>): Promise<void> {
  try {
    await db.initSchemaOnce();
  } catch (e) {
    if (e instanceof SchemaNewerThanCode) throw new StartRefused(e.message);
    throw e;
  }
  await d.settings.syncEntryTimeZone(config().entryTimeZone);
}

/** A start the operator must fix first; only server.ts ends the process, so callers and tests can catch it. */
export class StartRefused extends Error {
  override name = 'StartRefused';
}

/** A superuser reaches COPY … PROGRAM and every database of the server: in
 * production (even without NODE_ENV) a startup prohibition, unless DB_ALLOW_SUPERUSER=1 (UPGRADE.md). */
export async function warnAtSuperuser(db: Db): Promise<boolean> {
  if (!config().operation || !(await db.asSuperuserConnected())) return false;
  if (!config().dbAllowSuperuser)
    throw new StartRefused(
      '❌ [database] The app connects as superuser — start refused. Own role: UPGRADE.md#eigene-datenbankrolle; ' +
        'whoever runs it like this on purpose sets DB_ALLOW_SUPERUSER=1 (UPGRADE.md#superuser-ausnahme).',
    );
  log.warn(
    '⚠️  [database] The app connects as superuser (DB_ALLOW_SUPERUSER=1). Own role: UPGRADE.md#eigene-datenbankrolle.',
  );
  return true;
}

/** The tables' owner, like any role with BYPASSRLS, sees every account's rows without app.account:
 * row security would protect nothing. Its own escape hatch, so allowing a superuser does not allow this too. */
export async function warnAtRowSecurityBypass(db: Db): Promise<boolean> {
  if (!config().operation || (await db.asSuperuserConnected()) || !(await db.escapesRowSecurity())) return false;
  if (!config().dbAllowRowSecurityBypass)
    throw new StartRefused(
      '❌ [database] The runtime role owns the tables or has BYPASSRLS and so escapes row security — ' +
        'start refused. Own role: UPGRADE.md#eigene-datenbankrolle; whoever runs it like this on purpose ' +
        'sets DB_ALLOW_ROW_SECURITY_BYPASS=1 (UPGRADE.md#superuser-ausnahme).',
    );
  log.warn(
    '⚠️  [database] The runtime role escapes row security (DB_ALLOW_ROW_SECURITY_BYPASS=1). Own role: UPGRADE.md#eigene-datenbankrolle.',
  );
  return true;
}

/** Row security rests on the database's own proof (migration 0150). A process with jobs names
 * accounts without their secret and needs the jobs role; a web process whose role could do that
 * would hand it to any code running in it. Its own escape hatch: DB_ALLOW_WEB_ACCOUNT_ASSERT. */
export async function checkAccountProof(
  db: Db,
  o: { jobs: boolean; operation: boolean; allowed: boolean },
): Promise<void> {
  if (await db.settingOpensAccount())
    throw new StartRefused(
      "❌ [database] set_config('app.account') still opens an account: migration 0150 is missing — start refused.",
    );
  const may = await db.mayAssertAccount();
  if (o.jobs && !may)
    throw new StartRefused(
      '❌ [database] Jobs act for accounts without their secret, and this role may not (assert_account): ' +
        'connect the jobs process as the jobs role (PGUSER=brickinventory_jobs, UPGRADE.md#jobsrolle).',
    );
  if (o.jobs || !may || !o.operation) return;
  const why =
    'The web process may name any account without its secret (assert_account): connect it as ' +
    'brickinventory_app (UPGRADE.md#jobsrolle)';
  if (!o.allowed) throw new StartRefused(`❌ [database] ${why} — start refused.`);
  log.warn(`⚠️  [database] ${why} (DB_ALLOW_WEB_ACCOUNT_ASSERT=1).`);
}

/** A web-only process reaches sessions and the second factor only through the functions of migration 0171
 * (docs/SICHERHEIT.md); a role that still holds the table rights would let code in the process dump them.
 * postgres/app-role.sh (service db-grants) takes them away. */
export async function checkWebSignInTables(db: Db, o: { jobs: boolean; operation: boolean }): Promise<void> {
  if (o.jobs || !o.operation) return;
  const open = await db.webSignInTablesOpen();
  if (open.length)
    throw new StartRefused(
      `❌ [database] The web system role still reaches ${open.join(', ')} directly — start refused. ` +
        'Run postgres/app-role.sh again (docker compose run --rm db-grants, UPGRADE.md#systemrolle).',
    );
}

/** The marker in the run state. A restored older backup does not bring it
 * along; then the conversion runs again on the next start. */
// compat: secrets-v1-upgrade
export const LEGACY_STOCK_BRAND = 'altbestand_v2';

/** Once per database, before the first request and without a way out: decrypt()
 * only reads v2, and a voucher row without number_search would escape the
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
  await d.jobQueue.setState(LEGACY_STOCK_BRAND, d.clock.date().toISOString());
  return { rekeyed: n, prints: previous };
}

/** If the previous key is available (DATA_KEY_ALT_FILE), every start rewrites
 * everything only it opens with the new one. Concurrently running processes
 * do not disturb each other: every row is only replaced if it is unchanged. */
export async function keySwitch(d: Services): Promise<number | null> {
  if (!oldKey()) return null;
  const n = (await d.factors.encryptLegacySecrets({ all: true })) + (await d.vouchers.reencrypt({ all: true }));
  // Responses and fingerprints expire anyway and depend on the key; recomputing is not worth it.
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
export async function prepareDatabase(db: Db, d: Services, o: { jobs?: boolean } = {}): Promise<void> {
  // At startup instead of at the first encryption: a wrong or old
  // location of the key should appear in the startup log, and a key stuck in data/ ends the start.
  try {
    dataKey();
  } catch (e) {
    if (e instanceof DataKeyInDataFolder) throw new StartRefused(`❌ ${e.message}`);
    throw e;
  }
  await warnAtSuperuser(db);
  await warnAtRowSecurityBypass(db);
  await schemaReady(db, d);
  // Otherwise jobs, admin and login would silently see no row of the account tables.
  if (!(await db.systemFrameActs()))
    throw new Error(
      'the role for cross-account work is subject to row security: set PGSYSTEM_USER and ' +
        'PGSYSTEM_PASSWORD(_FILE) to the system role (postgres/app-role.sh, UPGRADE.md#systemrolle).',
    );
  const k = config();
  await checkAccountProof(db, { jobs: o.jobs !== false, operation: k.operation, allowed: k.dbAllowWebAccountAssert });
  await checkWebSignInTables(db, { jobs: o.jobs !== false, operation: k.operation });
  if (o.jobs === false) await waitOnLegacyStock(d);
  else {
    await legacyStockUpgrade(d);
    await keySwitch(d);
  }
  await d.images.startImageGapScan();
  await d.images.startImageDemand();
}
