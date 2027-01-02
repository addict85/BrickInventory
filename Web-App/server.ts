// First: an invalid value ends the start with a message before any module reads it.
import { config } from './startup/checkConfig';
import { installLog, log, logToDatabase, emptyLog } from './src/infra/log';
import http, { type Server } from 'node:http';
import type { Database } from './db/database';
import { errorMessage, logAndContinue } from './src/infra/error';
import { appBindingHint, confirmedExceptions, sessionSecretRule, startBans } from './src/infra/config';
import { hintWithoutBaseUrl } from './src/infra/baseUrl';
import { prepareDatabase, StartRefused } from './startup/database';
import { startJobs, stopJobs, type JobsRun } from './startup/jobsProcess';
import { wireProcess, type Services } from './startup/wiring';
import { buildApp } from './startup/app';
import { HTTP_DEADLINES } from './src/infra/httpDeadlines';
import { closeAllSse } from './src/http/sseRegistry';
import { closeAccountSlots, shareAccountSlots, SLOT_QUERY_MS } from './src/http/accountLimit';

import { closeBufferAndTicks } from './startup/shutdown';
import { registerCollectors, startMetricsServer } from './startup/metrics';
import { inSystemContext } from './src/infra/accountContext';
import { createDataDirs, DATA_DIR } from './src/infra/appPaths';

// The earliest statement after the hoisted imports: every later log line comes out as JSON.
installLog();

// Only log: usually a side task without catch, and a restart would tear down every running
// request and stream. After an uncaught exception the state is uncertain; Docker restarts.
process.on('unhandledRejection', (reason: unknown) => {
  log.error('[unhandledRejection] Unhandled promise rejection:', errorMessage(reason));
});
process.on('uncaughtException', err => {
  log.error('[uncaughtException] Uncaught exception:', err.stack || err.message);
  void emptyLog();
  setTimeout(() => process.exit(1), 500).unref();
});

/** Before the database: a start ban should not wait for it. */
function sessionSecret(): string {
  const r = sessionSecretRule(config());
  if ('refused' in r) {
    log.error(`❌ [session] ${r.refused}`);
    process.exit(1);
  }
  return r.secret;
}

/** Below Docker's 10 s stop timeout: the process exits and flushes its log before SIGKILL. */
const SHUTDOWN_TIMEOUT_MS = 8000;

interface Run {
  ending: boolean;
  jobs: JobsRun | null;
}

async function shutdown(
  run: Run,
  signal: string,
  httpServer: Server | null,
  jobs: boolean,
  access: Database,
  services: Services,
): Promise<void> {
  if (run.ending) return;
  run.ending = true;
  log.info(`[shutdown] ${signal} received — shutting the server down in order`);
  // Emergency brake for a hanging connection; exit code 0, because it is not an error.
  const emergencyBrake = setTimeout(() => {
    log.warn('[shutdown] deadline passed — forcing the exit');
    process.exit(0);
  }, SHUTDOWN_TIMEOUT_MS);
  emergencyBrake.unref();
  try {
    if (httpServer) {
      // SSE streams never end by themselves; close() would wait for them until the deadline.
      const ended = closeAllSse();
      if (ended) log.info(`[shutdown] ${ended} open event streams ended`);
      await new Promise<void>(resolve => httpServer.close(() => resolve()));
      log.info('[shutdown] no open HTTP connections left');
      await closeAccountSlots();
    }
    if (jobs && run.jobs) await stopJobs(services, run.jobs);
    await closeBufferAndTicks(access, services);
    await access.pool.end().catch(logAndContinue('server:end'));
    log.info('[shutdown] database connections closed');
    clearTimeout(emergencyBrake);
    process.exit(0);
  } catch (e) {
    log.error('[shutdown] error while ending:', errorMessage(e));
    process.exit(1);
  }
}

/** In operation a ban (data at risk) refuses the start, a confirmed exception is named at every start;
 * development skips both, old names only warn. */
function startChecks(k: ReturnType<typeof config>, web: boolean): void {
  if (k.operation) {
    const bans = startBans(undefined, DATA_DIR);
    if (bans.length) {
      for (const v of bans) log.error(`❌ ${v}`);
      process.exit(1);
    }
    for (const w of confirmedExceptions(undefined, DATA_DIR)) log.warn(`⚠️ ${w}`);
  }
  for (const v of k.renamed)
    log.warn(`⚠️ [start] variable renamed: ${v}, please switch .env over (UPGRADE.md#ausweichnamen).`);
  for (const v of k.deprecated) log.warn(`⚠️ [start] ${v} is no longer evaluated and can go (see UPGRADE.md).`);
  const unbindable = web ? appBindingHint(k) : null;
  if (unbindable) log.warn(`⚠️ ${unbindable}`);
  if (!k.appBaseUrl)
    hintWithoutBaseUrl(
      'start',
      'mails carry no links (confirmation, forgotten password), passkeys and the app QR code are off.',
    );
  if (!k.appBaseUrl && k.operation && web)
    log.error(
      '❌ [start] APP_BASE_URL is missing in operation (APP_BASE_URL_MISSING_OK=1): ' +
        'the host filter against DNS rebinding accepts only loopback and IP addresses, every name gets 421.',
    );
}

async function startListeners(services: Services, web: boolean): Promise<void> {
  const hints: [string, () => Promise<unknown>][] = [
    ['start:smtp-legacy', () => services.mail.reportSmtpLegacySetting()],
    ['start:smtp-sender', () => services.mail.reportUnusableSender()],
    ...services.account.addressHints(),
  ];
  if (web) for (const [where, hint] of hints) await hint().catch(logAndContinue(where));
  if (web) services.account.listenOnRevocation();
  // Without the change signal a removed household link keeps granting access from another process's cache.
  services.household.listenOnChanges();
  if (web) services.settings.listenForGlobalChanges();
}

/** One process per role (ROLE=web|jobs|both); several may start at once, initSchemaOnce lets one migrate. */
async function start(): Promise<void> {
  const k = config();
  const web = k.role !== 'jobs',
    jobs = k.role !== 'web';
  startChecks(k, web);
  const secret = web ? sessionSecret() : '';
  log.info(`[start] process ${process.pid}, role ${k.role}`);
  // Created here, not on import: acquisitions and settings start follow-up work in every process.
  const { db: access, services } = wireProcess();

  try {
    // System context: migrations, the first account and re-keying touch the rows of every account.
    await inSystemContext('start', () => prepareDatabase(access, services, { jobs }));
  } catch (e) {
    if (e instanceof StartRefused) {
      log.error(e.message);
      process.exit(1);
    }
    log.error('❌ Database initialisation failed:', errorMessage(e));
    log.error('   Check PostgreSQL connection settings (PGHOST, PGUSER, PGPASSWORD, PGDATABASE)');
    process.exit(1);
  }
  await createDataDirs().catch(logAndContinue('start:data-dirs'));
  logToDatabase(access.pool);
  registerCollectors(access, services.jobAdmin);
  if (!web && k.metricsPort) startMetricsServer(k.metricsPort, k.metricsToken);
  await startListeners(services, web);

  // Uploads and streams per account count across every web process (src/http/accountLimit.ts).
  if (web) shareAccountSlots(() => access.ownConnection(SLOT_QUERY_MS));
  // Accept requests only after the schema: the session store needs user_sessions.
  const httpServer = web
    ? http
        .createServer(
          { ...HTTP_DEADLINES },
          buildApp({ pool: access.systemWebPool, config: k, sessionSecret: secret, services }),
        )
        .listen(k.port, () => {
          log.info(`🧱 BrickInventory Manager — http://localhost:${k.port}`);
        })
    : null;
  const run: Run = { ending: false, jobs: null };
  process.on('SIGTERM', () => {
    void shutdown(run, 'SIGTERM', httpServer, jobs, access, services);
  });
  process.on('SIGINT', () => {
    void shutdown(run, 'SIGINT', httpServer, jobs, access, services);
  });
  // Outside inSystemContext: a job runs as its account (inJobFrame in src/jobQueue/service.ts).
  if (jobs) run.jobs = await startJobs(services);
}

// A half-started process would look healthy to Docker while serving nothing; exiting lets it restart.
start().catch((e: unknown) => {
  log.error('❌ [start] start failed:', errorMessage(e));
  process.exit(1);
});
