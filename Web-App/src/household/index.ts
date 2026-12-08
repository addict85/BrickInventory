/** The public face of the area; whatever needs the database is a service. */

export {
  HOUSEHOLD_CHANNEL,
  asIds,
  scopeKind,
} from './rules';
export type { Scope, ScopeInput, Writer, Viewer } from './rules';
export { createHousehold } from './area';
export type { HouseholdServices } from './area';
