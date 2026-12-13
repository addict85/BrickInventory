// First: an invalid value ends the start with a message before any module reads it.
import { config } from './startup/checkConfig';
// installLog() below turns every log line into a JSON line that goes to app_logs once the pool is up.
import { installLog, log, logToDatabase, emptyLog } from './src/infra/log';
import http, { type Server } from 'node:http';
import type { Db } from './db/database';
import { errorMessage, logAndContinue } from './src/infra/error';
import { startBans, startWarnings } from './src/infra/config';
import { hintWithoutBaseUrl } from './src/infra/baseUrl';
import { prepareDatabase, StartRefused } from './startup/database';
import { startJobs, stopJobs, type JobsRun } from './startup/jobsProcess';
import { wireProcess, type Services } from './startup/wiring';
import { buildApp } from './startup/app';
import { HTTP_DEADLINES } from './src/infra/httpDeadlines';
import { closeAllSse } from './src/http/sseRegistry';

import { closeBufferAndTicks } from './startup/shutdown';
import { registerCollectors, startMetricsServer } from './startup/metrics';
import { inSystemContext } from './src/infra/accountContext';

// Imports are hoisted, so this is the earliest point a statement can run: every later log line,
// including those of module bodies that log lazily, then comes out as JSON.
installLog();

// Only log: a rejected promise is usually a side task without catch;
// requests and jobs keep their state in the database. A restart would tear
// down all running requests and streams for it (unlike uncaughtException).
process.on('unhandledRejection', (reason: unknown) => {
  log.error('[unhandledRejection] Unhandled promise rejection:', errorMessage(reason));
});
process.on('uncaughtException', err => {
  // The state is uncertain afterwards (half-open transactions); Docker takes care of the restart.
  log.error('[uncaughtException] Uncaught exception:', err.stack || err.message);
  void emptyLog();
  setTimeout(() => process.exit(1), 500).unref();
});

// The placeholders from compose.yaml/README are public: with them
// anyone could create signed sessions themselves.
const PLACEHOLDER_SECRETS = [
  'change-me-to-a-long-random-string',
  'hier-langen-zufalls-string-eintragen',
  'brickinventory-manager-dev-secret',
];

/** The development secret only with an explicit NODE_ENV=development/test;
 * without NODE_ENV the same rules as in production apply. */
function sessionSecret(): string {
  const assigned = config().sessionSecret?.trim();
  if (config().development) return assigned || 'brickinventory-manager-dev-secret';
  const reason = !assigned
    ? 'SESSION_SECRET is not set — start refused. Set it in compose.yaml/ENV' +
      (config().production ? '.' : ', or NODE_ENV=development for development.')
    : PLACEHOLDER_SECRETS.includes(assigned)
      ? 'SESSION_SECRET still has the example value from compose.yaml — start refused. Enter a random value of your own, e.g. `openssl rand -base64 48`.'
      : assigned.length < 32
        ? 'SESSION_SECRET is too short (at least 32 characters are needed) — start refused.'
        : null;
  if (reason) {
    log.error(`❌ [session] ${reason}`);
    process.exit(1);
  }
  return config().sessionSecret!;
}

/** Below Docker's default stop timeout of 10 s, so the process ends itself (and flushes its log)
 * before Docker sends SIGKILL. */
const SHUTDOWN_TIMEOUT_MS = 8000;

/** What the start holds and the shutdown needs; a second signal finds `ending` set. */
interface Run {
  ending: boolean;
  jobs: JobsRun | null;
}

async function shutdown(
  run: Run,
  signal: string,
  httpServer: Server | null,
  jobs: boolean,
  access: Db,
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
    }
    // Running jobs stop safely and go back into the table.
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

/** Bans end the start in operation; warnings, renamed and dropped variables only go to the log. */
function startChecks(k: ReturnType<typeof config>, web: boolean): void {
  if (k.operation) {
    const bans = startBans();
    if (bans.length) {
      for (const v of bans) log.error(`❌ ${v}`);
      process.exit(1);
    }
    for (const w of startWarnings()) log.warn(`⚠️ ${w}`);
  }
  for (const v of k.renamed) log.warn(`⚠️ [start] variable renamed: ${v}, please switch .env over (UPGRADE.md 70).`);
  for (const v of k.deprecated) log.warn(`⚠️ [start] ${v} is no longer evaluated and can go (see UPGRADE.md).`);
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
  // Hints into the log: one that fails holds up neither the start nor the others.
  const hints: [string, () => Promise<unknown>][] = [
    ['start:smtp-legacy', () => services.mail.reportSmtpLegacySetting()],
    ...services.account.addressHints(),
  ];
  if (web) for (const [where, hint] of hints) await hint().catch(logAndContinue(where));
  if (web) services.account.listenOnRevocation();
  // Web and jobs (also separate processes) clear their household memory on every change.
  services.household.listenOnChanges();
  // A global value from another process (follow-up run, second web process) clears the setup state.
  if (web) services.settings.listenForGlobalChanges();
}

/** One process per role (ROLE=web|jobs|both); several may start at once, initSchemaOnce lets one migrate. */
async function start(): Promise<void> {
  const k = config();
  const web = k.role !== 'jobs',
    jobs = k.role !== 'web';
  startChecks(k, web);
  const secret = web ? sessionSecret() : ''; // before the database: a start ban should not wait for it
  log.info(`[start] process ${process.pid}, role ${k.role}`);
  // Database access and wiring are created here, not on import of a module;
  // acquisitions and settings trigger their follow-up work in every process.
  const { db: access, services } = wireProcess();

  try {
    // Migrations, first start and re-keying go across all accounts.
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
  logToDatabase(access.pool);
  registerCollectors(access, services.jobQueue);
  // The web process serves /metrics itself (startup/app.ts); the jobs-only one has no HTTP server.
  if (!web && k.metricsPort) startMetricsServer(k.metricsPort, k.metricsToken);
  await startListeners(services, web);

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
  // Not inside inSystemContext: a job runs as its account, and only kinds registered as
  // cross-account get the system context (inJobFrame in src/jobQueue/service.ts).
  if (jobs) run.jobs = await startJobs(services);
}

// A half-started process would look healthy to Docker while serving nothing; exiting lets it restart.
start().catch((e: unknown) => {
  log.error('❌ [start] start failed:', errorMessage(e));
  process.exit(1);
});
