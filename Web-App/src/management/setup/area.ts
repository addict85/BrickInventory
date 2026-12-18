/** The setup facade: the first-run wizard and the global settings the administrator saves. */
import { bound, buildArea, type Inspect } from '../../infra/area';
import { access, type ManagementContext, type ManagementDependencies } from '../context';
import * as saveSettings from './saveSettings';
import * as setupWizard from './setupWizard';

export function createInstanceSetup(a: ManagementDependencies, inspect?: Inspect<ManagementContext>) {
  return buildArea(
    a,
    access,
    (k: ManagementContext) => ({
      saveSettings: bound(k)(saveSettings.saveSettings),
      setupWizard: bound(k)(setupWizard.setupWizard),
      completeSetup: bound(k)(setupWizard.completeSetup),
      smtpTest: bound(k)(setupWizard.smtpTest),
    }),
    inspect,
  );
}

export type InstanceSetupServices = ReturnType<typeof createInstanceSetup>;
