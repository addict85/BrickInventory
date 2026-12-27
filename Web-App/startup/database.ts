import type { Database } from '../db/database';
import { SchemaNewerThanCode } from '../db/migrate';
import { oldKey, dataKey, existingDataKey, keyFile, DataKeyInDataFolder } from '../src/infra/secret';
import { config } from '../src/infra/config';
import type { Services } from './wiring';
import { log } from '../src/infra/log';

/** The schema, then the values its triggers read: the settings area owns them, db/ knows no areas. */
export async function schemaReady(db: Database, d: Pick<Services, 'settings' | 'registration'>): Promise<void> {
  try {
    await db.initSchemaOnce();
  } catch (e) {
    if (e instanceof SchemaNewerThanCode) throw new StartRefused(e.message);
    throw e;
  }
  await d.settings.syncEntryTimeZone(config().entryTimeZone);
  d.registration.moveLegacyStartPassword();
}

/** A start the operator must fix first; only server.ts ends the process, so callers and tests can catch it. */
export class StartRefused extends Error {
  override name = 'StartRefused';
}

/** A superuser reaches COPY … PROGRAM and every database: banned in production unless DB_ALLOW_SUPERUSER=1. */
export async function warnAboutSuperuser(db: Database): Promise<boolean> {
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

/** A BYPASSRLS role sees every account's rows, so row security would protect nothing; own escape hatch.
 * @internal only tests read it */
export async function warnAboutRowSecurityBypass(db: Database): Promise<boolean> {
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

/** A web process whose role may name accounts without their secret (migration 0150) would hand that
 * to any code running in it. Escape hatch: DB_ALLOW_WEB_ACCOUNT_ASSERT.
 * @internal only tests read it */
export async function checkAccountProof(
  db: Database,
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

/** The jobs service parses foreign CSV, PDF and images; its cross-account frame runs as the jobs system role,
 * which reaches rows by named policies only. A system role with BYPASSRLS would hand every row to code running
 * there. Escape hatch: DB_ALLOW_JOBS_SYSTEM_BYPASS; a superuser passes with DB_ALLOW_SUPERUSER.
 * @internal only tests read it */
export async function checkJobsSystemRole(
  db: Database,
  o: { jobs: boolean; operation: boolean; allowed: boolean; superuserAllowed: boolean },
): Promise<void> {
  if (!o.jobs || !o.operation) return;
  const { escapes, superuser } = await db.systemRoleEscapes();
  if (!escapes || (superuser && o.superuserAllowed)) return;
  const why =
    'The system role of the jobs process lifts row security (BYPASSRLS or table owner): connect it as ' +
    'brickinventory_system_jobs (PGSYSTEM_USER, UPGRADE.md#jobs-systemrolle)';
  if (!o.allowed) throw new StartRefused(`❌ [database] ${why} — start refused.`);
  log.warn(`⚠️  [database] ${why} (DB_ALLOW_JOBS_SYSTEM_BYPASS=1).`);
}

/** A web role that still holds the rights on the session tables (migration 0171) would let code in the
 * process dump them; postgres/app-role.sh takes them away. A superuser keeps every right whatever the
 * script does, so DB_ALLOW_SUPERUSER is its only way through; for any other role the flag changes nothing.
 * @internal only tests read it */
export async function checkWebSignInTables(
  db: Database,
  o: { jobs: boolean; operation: boolean; superuserAllowed?: boolean },
): Promise<void> {
  if (o.jobs || !o.operation) return;
  const { tables: open, superuser } = await db.webSignInTablesOpen();
  if (open.length && !(superuser && o.superuserAllowed))
    throw new StartRefused(
      `❌ [database] The web system role still reaches ${open.join(', ')} directly — start refused. ` +
        'Run postgres/app-role.sh again (docker compose run --rm db-grants, UPGRADE.md#systemrolle).',
    );
}

/** A restored older backup lacks the marker; then the conversion runs again on the next start.
 * @internal only tests read it */
// compat: secrets-v1-upgrade
export const LEGACY_DATA_MARKER = 'altbestand_v2';

/** Before the first request: decrypt() only reads v2, and a voucher row without number_search would
 * escape the duplicate check. @returns null if the marker is already set
 * @internal only tests read it */
export async function legacyDataUpgrade(d: Services): Promise<{ rekeyed: number; prints: number } | null> {
  if (await d.jobState.readState(LEGACY_DATA_MARKER)) return null;
  const n =
    (await d.vouchers.reencrypt()) +
    (await d.factors.encryptLegacySecrets()) +
    (await d.idempotency.reencryptResponses());
  if (n) log.info(`[secret] ${n} secrets re-encrypted to v2 (with context)`);
  const previous = await d.idempotency.deleteOldFingerprints();
  if (previous) log.info(`[idempotency] ${previous} entries with the old fingerprint (SHA-256 of the body) deleted`);
  await d.jobState.setState(LEGACY_DATA_MARKER, d.clock.date().toISOString());
  return { rekeyed: n, prints: previous };
}

/** Every start of the jobs service, not once behind a marker: a restored older backup brings plaintext
 * addresses and names back, and the check finds nothing to do in a sealed database.
 * @internal only tests read it */
export async function sealPersonalData(d: Pick<Services, 'account' | 'shares'>): Promise<number> {
  const n = (await d.account.sealPersonalData()) + (await d.shares.sealPersonalData());
  if (n) log.info(`[personal data] ${n} rows with addresses or names sealed`);
  return n;
}

/** With the previous key (DATA_KEY_ALT_FILE) every start re-encrypts; a row is replaced only if unchanged.
 * @internal only tests read it */
export async function keySwitch(d: Services): Promise<number | null> {
  if (!oldKey()) return null;
  const n =
    (await d.factors.encryptLegacySecrets({ all: true })) +
    (await d.vouchers.reencrypt({ all: true })) +
    (await d.account.sealPersonalData({ all: true })) +
    (await d.shares.sealPersonalData({ all: true }));
  // Responses and fingerprints expire anyway and depend on the key; recomputing is not worth it.
  await d.idempotency.forgetAll();
  log.info(
    `[secret] key rotation: ${n} values written with the new key. The previous one ` +
      '(DATA_KEY_ALT_FILE) can go once every account with a second factor has new recovery codes (UPGRADE.md).',
  );
  return n;
}

/** The web role must not touch vouchers: it waits for the jobs service to convert the legacy data. */
async function waitForLegacyData(d: Services, tick = 2000): Promise<void> {
  for (let n = 0; !(await d.jobState.readState(LEGACY_DATA_MARKER)); n++) {
    if (n % 15 === 0) log.info('[secret] waiting until the jobs service has moved the secrets to v2');
    await new Promise(r => setTimeout(r, tick));
  }
}

/** Set by the first start that had a key; together with the legacy marker it says the database holds secrets.
 * @internal only tests read it */
export const DATA_KEY_IN_USE = 'data_key_in_use';

/** A key file is created only for a database that has never held a secret: a new key for an old database
 * would lock away every TOTP secret, voucher number and PIN for good. DATA_KEY_CREATE=1 is the operator's
 * word that the old key is lost.
 * @internal only tests read it */
export async function prepareDataKey(d: Pick<Services, 'jobState' | 'clock'>): Promise<void> {
  try {
    if (!existingDataKey()) {
      const inUse =
        (await d.jobState.readState(DATA_KEY_IN_USE)) !== null ||
        (await d.jobState.readState(LEGACY_DATA_MARKER)) !== null;
      if (inUse && !config().dataKeyCreate)
        throw new StartRefused(
          `❌ [secret] No data key at ${keyFile()}, but this database already holds values encrypted with one ` +
            '(second factor, vouchers, idempotency, mail password, addresses and names) — start refused instead of creating a new key ' +
            'that could never open them. Put the key back from the backup (UPGRADE.md#schluessel-ordner); only ' +
            'if it is lost for good, start once with DATA_KEY_CREATE=1.',
        );
      if (inUse)
        log.warn('⚠️  [secret] DATA_KEY_CREATE=1: a new data key; every value encrypted before stays unreadable.');
    }
    dataKey();
  } catch (e) {
    if (e instanceof DataKeyInDataFolder) throw new StartRefused(`❌ ${e.message}`);
    throw e;
  }
  if ((await d.jobState.readState(DATA_KEY_IN_USE)) === null)
    await d.jobState.setState(DATA_KEY_IN_USE, d.clock.date().toISOString());
}

/** In every process: the image helpers keep state in memory. Re-encryption only with `jobs`, whose
 * system role alone reaches the vouchers. */
export async function prepareDatabase(db: Database, d: Services, o: { jobs?: boolean } = {}): Promise<void> {
  await warnAboutSuperuser(db);
  await warnAboutRowSecurityBypass(db);
  await schemaReady(db, d);
  // At startup, so a wrong key location shows in the start log instead of at the first encryption.
  await prepareDataKey(d);
  // Otherwise jobs, admin and login would silently see no row of the account tables.
  if (!(await db.systemFrameActs()))
    throw new Error(
      'the role for cross-account work is subject to row security: set PGSYSTEM_USER and ' +
        'PGSYSTEM_PASSWORD(_FILE) to the system role (postgres/app-role.sh, UPGRADE.md#systemrolle).',
    );
  const appConfig = config();
  await checkAccountProof(db, {
    jobs: o.jobs !== false,
    operation: appConfig.operation,
    allowed: appConfig.dbAllowWebAccountAssert,
  });
  await checkWebSignInTables(db, {
    jobs: o.jobs !== false,
    operation: appConfig.operation,
    superuserAllowed: appConfig.dbAllowSuperuser,
  });
  await checkJobsSystemRole(db, {
    jobs: o.jobs !== false,
    operation: appConfig.operation,
    allowed: appConfig.dbAllowJobsSystemBypass,
    superuserAllowed: appConfig.dbAllowSuperuser,
  });
  if (o.jobs === false) await waitForLegacyData(d);
  else {
    await legacyDataUpgrade(d);
    await sealPersonalData(d);
    await keySwitch(d);
  }
  await d.imageMisses.startImageGapScan();
  await d.images.startImageDemand();
}
