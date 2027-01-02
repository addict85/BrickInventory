/** The entry point into the area: others import only from here, so that the split into
 * files below stays free. Whatever needs the database or follow-up work is created in area.ts. */

export { createSets } from './area';
export type {
  SetsServices,
  SetCsvImportServices,
  SetPricesServices,
  SetChangesServices,
  SetMissingServices,
} from './area';
export { INSTRUCTION_ROOT } from './instructions';
export { SetCsvPayload } from './csvImport';
export { restoreInstructions } from './repository/setDetail';
