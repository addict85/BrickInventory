/** The migration service (compose.yaml) migrates as the migration role and exits; app and jobs run
 * with a role that may not change the schema. */
import { wireProcess } from './wiring';
import { schemaReady, warnAboutSuperuser } from './database';
import { cleanUpOldBackups } from '../db/migrate';
import { errorMessage } from '../src/infra/error';
import { log } from '../src/infra/log';

async function migrate(): Promise<void> {
  const { db, services } = wireProcess();
  try {
    await warnAboutSuperuser(db);
    // Without CREATE initSchemaOnce only checked and reported success without having migrated.
    if (!(await db.changeMaySchema()))
      throw new Error(
        'This role may not change the schema: PGUSER must be the migration role (UPGRADE.md#migrationsrolle).',
      );
    await schemaReady(db, services);
    const removed = await cleanUpOldBackups(db);
    if (removed) log.info(`[migration] ${removed} expired pre-migration cop(y/ies) removed`);
  } finally {
    await db.pool.end();
  }
}

migrate().then(
  () => process.exit(0),
  (e: unknown) => {
    log.error('❌ [migration] failed:', errorMessage(e));
    process.exit(1);
  },
);
