/** /api/v2/admin — the contract marks every route `admin`, so no handler can forget the check. */
import { accessGuards } from '../../src/account/http';
import { proxyHintStatus } from '../../src/http/proxyHint';
import { pageFrom } from '../../src/infra/page';
import { contractRouter, type ContractRequest } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';

type Deps = Pick<
  Services,
  | 'settings'
  | 'jobQueue'
  | 'jobAdmin'
  | 'catalog'
  | 'catalogSync'
  | 'account'
  | 'login'
  | 'accesses'
  | 'accountAdmin'
  | 'externalSources'
  | 'management'
  | 'devices'
>;

export function buildAdminRouter(d: Deps) {
  const router = contractRouter('/api/v2', accessGuards(d), { largeIds: true });
  router.endpoint('GET /api/v2/admin/job-queue', req => getAdminJobQueue(d, req));
  router.endpoint('POST /api/v2/admin/job-queue/:id/cancel', req => postAdminJobQueueCancel(d, req));
  router.endpoint('POST /api/v2/admin/job-queue/:id/retry', req => postAdminJobQueueRetry(d, req));
  router.endpoint('POST /api/v2/admin/job-queue/kind/:kind/now', req => postAdminJobQueueKindNow(d, req));
  router.endpoint('DELETE /api/v2/admin/job-queue/kind/:kind', req => deleteAdminJobQueueKind(d, req));
  router.endpoint('POST /api/v2/admin/trigger-csv-sync', () => postAdminTriggerCsvSync(d));
  router.endpoint('GET /api/v2/admin/audit-log', () => getAdminAuditLog(d));
  router.endpoint('GET /api/v2/admin/cache-stats', () => getAdminCacheStats(d));
  router.endpoint('GET /api/v2/admin/image-diag/:setNumber', req => getAdminImageDiag(d, req));
  router.endpoint('POST /api/v2/admin/forget-image-misses', req => postAdminForgetImageMisses(d, req));
  router.endpoint('POST /api/v2/admin/cache-clear', req => postAdminCacheClear(d, req));
  router.endpoint('GET /api/v2/admin/cache-ttl', () => getAdminCacheTtl(d));
  router.endpoint('GET /api/v2/admin/request-binding', () => d.devices.bindingOverview());
  router.endpoint('POST /api/v2/admin/cache-ttl', req => postAdminCacheTtl(d, req));
  router.endpoint('POST /api/v2/admin/default-condition', req => postAdminDefaultCondition(d, req));
  router.endpoint('GET /api/v2/admin/api-limits', () => getAdminApiLimits(d));
  router.endpoint('PUT /api/v2/admin/api-limits', req => putAdminApiLimits(d, req));
  router.endpoint('POST /api/v2/admin/reimport-instructions', () => postAdminReimportInstructions(d));
  router.endpoint('GET /api/v2/admin/job-status', () => getAdminJobStatus(d));
  router.endpoint('POST /api/v2/admin/trigger-price-job', () => postAdminTriggerPriceJob(d));
  router.endpoint('POST /api/v2/admin/catalog-images', req => postAdminCatalogImages(d, req));
  router.endpoint('POST /api/v2/admin/redownload-missing-images', () => postAdminRedownloadMissingImages(d));
  router.endpoint('GET /api/v2/admin/logs', req => getAdminLogs(d, req));
  router.endpoint('GET /api/v2/admin/brickset-queue', req => getAdminBricksetQueue(d, req));
  router.endpoint('POST /api/v2/admin/brickset-queue/:setNumber/retry', req => postAdminBricksetQueueRetry(d, req));
  router.endpoint('DELETE /api/v2/admin/brickset-queue/:setNumber', req => deleteAdminBricksetQueue(d, req));
  router.endpoint('GET /api/v2/admin/jobs', req => getAdminJobs(d, req));
  router.endpoint('POST /api/v2/admin/job-schedule', req => postAdminJobSchedule(d, req));
  router.endpoint('POST /api/v2/admin/img-probe', req => postAdminImgProbe(d, req));
  router.endpoint('POST /api/v2/admin/price-probe', req => postAdminPriceProbe(d, req));
  return router;
}

async function getAdminJobQueue(d: Deps, req: ContractRequest<'GET /api/v2/admin/job-queue'>) {
  return await d.management.jobsOverview({ status: req.queryArgs.status, kind: req.queryArgs.kind });
}

async function postAdminJobQueueCancel(d: Deps, req: ContractRequest<'POST /api/v2/admin/job-queue/:id/cancel'>) {
  return await d.jobAdmin.cancelJob(req.pathArgs.id);
}

async function postAdminJobQueueRetry(d: Deps, req: ContractRequest<'POST /api/v2/admin/job-queue/:id/retry'>) {
  return await d.jobAdmin.retryJob(req.pathArgs.id);
}

async function postAdminJobQueueKindNow(d: Deps, req: ContractRequest<'POST /api/v2/admin/job-queue/kind/:kind/now'>) {
  return await d.jobAdmin.jobKindNow(req.pathArgs.kind);
}

async function deleteAdminJobQueueKind(d: Deps, req: ContractRequest<'DELETE /api/v2/admin/job-queue/kind/:kind'>) {
  return await d.management.clearJobType(req.pathArgs.kind);
}

async function postAdminTriggerCsvSync(d: Deps) {
  // If the job is already running, it stays at that one run.
  await d.management.runCatalogSyncNow();
  return {};
}

async function getAdminAuditLog(d: Deps) {
  return { entries: await d.accountAdmin.managementLog() };
}

async function getAdminCacheStats(d: Deps) {
  return await d.management.cacheStats();
}

// Answers the recurring questions about an empty tile in one
// response: database, disk, proxy, missing marker.
async function getAdminImageDiag(d: Deps, req: ContractRequest<'GET /api/v2/admin/image-diag/:setNumber'>) {
  const sn = req.pathArgs.setNumber;

  return await d.management.imageDiagnostics(sn);
}

// A missing marker blocked an image for seven days, with no way back.
async function postAdminForgetImageMisses(d: Deps, req: ContractRequest<'POST /api/v2/admin/forget-image-misses'>) {
  const sets = Array.isArray(req.input.set_numbers) ? req.input.set_numbers.map(String) : null;
  const removed = await d.management.forgetImageMisses(sets, req.input.thumbs === true);
  // The other processes refresh the marker from the table every five minutes.
  return { removed, hint: 'Takes effect in every worker process within five minutes.' };
}

// Global (price_cache applies to all accounts), hence only for administrators.
async function postAdminCacheClear(d: Deps, req: ContractRequest<'POST /api/v2/admin/cache-clear'>) {
  await d.management.clearCaches(!!req.input.all);
  return { message: req.input.all ? 'Alle Caches geleert' : 'Preis-Cache geleert' };
}

async function getAdminCacheTtl(d: Deps) {
  return { ttl: String(await d.settings.globalSetting('price_cache_ttl')) };
}

async function postAdminCacheTtl(d: Deps, req: ContractRequest<'POST /api/v2/admin/cache-ttl'>) {
  await d.settings.setGlobalValue('price_cache_ttl', req.input.ttl);
  return { ttl: req.input.ttl };
}

async function postAdminDefaultCondition(d: Deps, req: ContractRequest<'POST /api/v2/admin/default-condition'>) {
  await d.settings.setGlobalValue('default_price_condition', req.input.condition);
  return { condition: req.input.condition };
}

async function getAdminApiLimits(d: Deps) {
  const [rb, bl, bs, bo] = await Promise.all([
    d.externalSources.quotaLimit('rebrickable'),
    d.externalSources.quotaLimit('bricklink'),
    d.externalSources.quotaLimit('brickset'),
    d.externalSources.quotaLimit('brickowl'),
  ]);
  return { limits: { rebrickable: rb, bricklink: bl, brickset: bs, brickowl: bo } };
}

async function putAdminApiLimits(d: Deps, req: ContractRequest<'PUT /api/v2/admin/api-limits'>) {
  const { rebrickable, bricklink, brickset, brickowl } = req.input;
  if (rebrickable !== undefined) await d.settings.setGlobalValue('api_limit_rebrickable', rebrickable);
  if (bricklink !== undefined) await d.settings.setGlobalValue('api_limit_bricklink', bricklink);
  if (brickowl !== undefined) await d.settings.setGlobalValue('api_limit_brickowl', brickowl);
  if (brickset !== undefined) {
    const oldLimit = await d.settings.globalSetting('api_limit_brickset');
    await d.settings.setGlobalValue('api_limit_brickset', brickset);
    await d.management.bricksetLimitSet(oldLimit, Number(brickset));
  }
  return {};
}

async function postAdminReimportInstructions(d: Deps) {
  const enqueued = await d.management.requeueInstructions();
  if (!enqueued) return { enqueued: 0, message: 'Alle Sets haben bereits Anleitungen' };
  return { enqueued };
}

// One address for webapp and app; the admin guard accepts both credentials.
async function getAdminJobStatus(d: Deps) {
  return await d.management.priceJobStatus();
}

async function postAdminTriggerPriceJob(d: Deps) {
  return { started: await d.management.runPriceJobNow() };
}

// Fills the image stock in advance instead of only while browsing.
async function postAdminCatalogImages(d: Deps, req: ContractRequest<'POST /api/v2/admin/catalog-images'>) {
  return await d.management.queueCatalogImages(req.input.all_again === true);
}

// Images that exist according to image_local, but whose file is missing.
async function postAdminRedownloadMissingImages(d: Deps) {
  // Only the enqueueing is awaited; the progress appears in the
  // monitoring under "Image download (CDN)".
  await d.management.reloadMissingImages();
  return { started: true };
}

async function getAdminLogs(d: Deps, req: ContractRequest<'GET /api/v2/admin/logs'>) {
  const minutes = Math.min(2880, Math.max(1, req.queryArgs.minutes || 15));
  const rows = await d.management.serverLogSince(minutes);
  return { minutes, count: rows.length, logs: rows };
}

async function getAdminBricksetQueue(d: Deps, req: ContractRequest<'GET /api/v2/admin/brickset-queue'>) {
  const rows = await d.catalogSync.bricksetList();
  const { entries, ...page } = pageFrom(rows, req.queryArgs);
  return { count: rows.length, entries: entries, ...page };
}

async function postAdminBricksetQueueRetry(
  d: Deps,
  req: ContractRequest<'POST /api/v2/admin/brickset-queue/:setNumber/retry'>,
) {
  const sn = req.pathArgs.setNumber;
  await d.management.retryBrickset(sn);
  return { set_number: sn };
}

async function deleteAdminBricksetQueue(
  d: Deps,
  req: ContractRequest<'DELETE /api/v2/admin/brickset-queue/:setNumber'>,
) {
  const sn = req.pathArgs.setNumber;
  await d.management.removeBrickset(sn);
  return { set_number: sn };
}

async function getAdminJobs(d: Deps, req: ContractRequest<'GET /api/v2/admin/jobs'>) {
  return { ...(await d.management.jobMonitor()), proxy_hint: proxyHintStatus(req.app) };
}

// Body: { name, time: "HH:MM" } for daily jobs or { name: 'priceJob',
// minutes } for the interval. Takes effect immediately.
async function postAdminJobSchedule(d: Deps, req: ContractRequest<'POST /api/v2/admin/job-schedule'>) {
  const { name, time, minutes } = req.input || {};
  await d.management.setJobSchedule(name, time, minutes);
  return {};
}

/** Requests an image URL from the SERVER (with, without referer, without headers) to distinguish "missing", "hotlink
 * protection" and "unreachable". POST, because a foreign page could trigger a GET with a Lax cookie via a link. */
async function postAdminImgProbe(d: Deps, req: ContractRequest<'POST /api/v2/admin/img-probe'>) {
  return await d.management.imageProbe(req.input.url);
}

/** Everything that flows into the market price display of a set, optionally with
 * the current BrickLink response; POST for the same reason as above. */
async function postAdminPriceProbe(d: Deps, req: ContractRequest<'POST /api/v2/admin/price-probe'>) {
  return await d.management.priceProbe(req.apiUser.user_id, req.input.set, req.input.live ?? false);
}
