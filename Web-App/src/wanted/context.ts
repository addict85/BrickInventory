/** What the services get; separate from area.ts so no import cycle forms. */
import type { Database } from '../../db/database';
import { bindAll, type Context } from '../infra/area';
import * as wanted from './repository/wanted';
import * as wantedList from './repository/wantedList';
import type { SettingsServices } from '../settings';
import type { HouseholdServices } from '../household';
import type { CatalogServices, BricklinkServices } from '../catalog';
import type { FinancesServices, PriceAlertsServices } from '../finances';
import type { SetsServices } from '../sets';
import type { ExternalSourcesServices } from '../externalSources';
import type { ImagesServices } from '../images';
import type { Clock } from '../infra/clock';

export interface WantedDependencies {
  clock: Clock;
  db: Database;
  settings: SettingsServices;
  household: HouseholdServices;
  catalog: CatalogServices;
  bricklink: BricklinkServices;
  finances: FinancesServices;
  priceAlerts: PriceAlertsServices;
  externalSources: ExternalSourcesServices;
  images: ImagesServices;
  sets: SetsServices;
}

export const access = (db: Database) => ({
  wanted: {
    ...bindAll(db, wanted),
  },
  // Cross-reference lookups for the BrickLink wanted-list XML import (BL→RB number mapping).
  wantedList: {
    ...bindAll(db, wantedList),
  },
});
export type WantedContext = Context<WantedDependencies, ReturnType<typeof access>>;
