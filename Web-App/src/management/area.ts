import { bound, buildArea, type Inspect } from '../infra/area';
import { managementJobKinds } from './jobs';
import * as dataExport from './dataExport';
import * as diagnostics from './diagnostics';
import * as service from './service';
import * as health from './health';
import * as jobMonitor from './jobMonitor';
import { createInstanceSetup } from './setup';
import * as background from './background';
import { access, type ManagementDependencies, type ManagementContext } from './context';

export type { ManagementDependencies, ManagementContext } from './context';

/** One callback per facade name, so a test can look into each facade's context. */
type InspectFacade = (facade: string) => Inspect<ManagementContext> | undefined;

/** Administration across all areas; the first-run setup is a facade of its own (setup/). */
export function createManagement(a: ManagementDependencies, inspect?: InspectFacade) {
  return {
    management: createManagementCore(a, inspect?.('management')),
    instanceSetup: createInstanceSetup(a, inspect?.('instanceSetup')),
  };
}

function createManagementCore(a: ManagementDependencies, inspect?: Inspect<ManagementContext>) {
  return buildArea(
    a,
    access,
    (k: ManagementContext) => ({
      jobKinds: () => managementJobKinds(k),
      dataZip: bound(k)(dataExport.dataZip),
      importConfig: bound(k)(dataExport.importConfig),
      exportConfig: bound(k)(dataExport.exportConfig),
      priceProbe: bound(k)(diagnostics.priceProbe),
      imageProbe: bound(k)(diagnostics.imageProbe),
      imageDiagnostics: bound(k)(diagnostics.imageDiagnostics),
      cacheStats: bound(k)(service.cacheStats),
      requeueInstructions: bound(k)(service.requeueInstructions),
      priceJobStatus: bound(k)(service.priceJobStatus),
      queueCatalogImages: bound(k)(service.queueCatalogImages),
      forgetImageMisses: bound(k)(service.forgetImageMisses),
      serverLogSince: bound(k)(service.serverLogSince),
      clearCaches: bound(k)(service.clearCaches),
      bricksetLimitSet: bound(k)(service.bricksetLimitSet),
      runPriceJobNow: bound(k)(service.runPriceJobNow),
      reloadMissingImages: bound(k)(service.reloadMissingImages),
      runCatalogSyncNow: bound(k)(service.runCatalogSyncNow),
      retryBrickset: bound(k)(service.retryBrickset),
      removeBrickset: bound(k)(service.removeBrickset),
      setJobSchedule: bound(k)(service.setJobSchedule),
      checkSource: bound(k)(service.checkSource),
      healthReport: bound(k)(health.healthReport),
      databaseReady: bound(k)(health.databaseReady),
      jobMonitor: bound(k)(jobMonitor.jobMonitor),
      jobsOverview: bound(k)(background.jobsOverview),
      clearJobType: bound(k)(background.clearJobType),
    }),
    inspect,
  );
}

export type ManagementServices = ReturnType<typeof createManagement>['management'];
export type { InstanceSetupServices } from './setup';
