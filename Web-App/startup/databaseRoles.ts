/** The one-off services db-roles and db-grants (compose.yaml): creates or adjusts the database roles and
 * their grants as superuser, before the migrations and after them, and exits. It ships in the app image, so
 * the grants always belong to the same release as the migrations; without Docker postgres/app-role.sh does
 * the same with psql. */
import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { ownRoleSettings } from '../src/infra/configChecks';
import { errorMessage } from '../src/infra/error';
import { log } from '../src/infra/log';

const ROLE_SQL = path.join(__dirname, '..', 'postgres', 'app-role.sql');

async function setUpRoles(): Promise<void> {
  const { connection, settings } = ownRoleSettings();
  const client = new Client({
    ...connection,
    connectionTimeoutMillis: 10_000,
    // The migration role can create schemas, functions and ALTER DATABASE … SET; none of that may act in
    // this superuser session. Connection options beat the database's settings.
    options: '-c search_path=pg_catalog,pg_temp -c role=none -c default_transaction_read_only=off',
  });
  client.on('notice', n => log.info(n.message));
  await client.connect();
  try {
    // As parameters: a password in the statement's text could end in the database's log.
    for (const [name, value] of Object.entries(settings))
      await client.query('SELECT pg_catalog.set_config($1, $2, false)', [name, value]);
    // One message is one transaction: a failure leaves the previous roles and grants as they were.
    await client.query(fs.readFileSync(ROLE_SQL, 'utf8'));
    log.info('[app-role] database roles and grants are up to date');
  } finally {
    await client.end();
  }
}

setUpRoles().then(
  () => process.exit(0),
  (e: unknown) => {
    log.error('❌ [app-role] failed:', errorMessage(e));
    process.exit(1);
  },
);
