/** The setup facade: the first-run wizard and the global settings the administrator saves. */
import { bindAll, buildArea, type Inspect } from '../../infra/area';
import { access, type ManagementContext, type ManagementDependencies } from '../context';
import * as saveSettings from './saveSettings';
import * as setupWizard from './setupWizard';

export function createInstanceSetup(a: ManagementDependencies, inspect?: Inspect<ManagementContext>) {
  return buildArea(
    a,
    access,
    (k: ManagementContext) => ({
      ...bindAll(k, saveSettings, ['saveSettings']),
      ...bindAll(k, setupWizard),
    }),
    inspect,
  );
}

export type InstanceSetupServices = ReturnType<typeof createInstanceSetup>;
