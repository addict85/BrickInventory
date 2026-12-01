/** The public side of the area: everyone else imports only from here, the shape below stays free to change. */
export type { Correction } from './wantedResolution';
export { createWanted } from './area';
export { financeReadModel as wantedFinanceReadModel } from './repository/financeReadModel';
export type { WantedServices, WantedContext } from './area';
