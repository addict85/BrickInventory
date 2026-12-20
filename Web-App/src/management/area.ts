import { bindAll, buildArea, type Inspect } from '../infra/area';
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
      ...bindAll(k, dataExport, ['dataZip', 'importConfig', 'exportConfig']),
      ...bindAll(k, diagnostics),
      ...bindAll(k, service, [
        'cacheStats',
        'requeueInstructions',
        'priceJobStatus',
        'queueCatalogImages',
        'forgetImageMisses',
        'serverLogSince',
        'clearCaches',
        'bricksetLimitSet',
        'runPriceJobNow',
        'reloadMissingImages',
        'runCatalogSyncNow',
        'retryBrickset',
        'removeBrickset',
        'setJobSchedule',
        'checkSource',
      ]),
      ...bindAll(k, health),
      ...bindAll(k, jobMonitor),
      ...bindAll(k, background),
    }),
    inspect,
  );
}

export type ManagementServices = ReturnType<typeof createManagement>['management'];
export type { InstanceSetupServices } from './setup';
