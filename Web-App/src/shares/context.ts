/** What the services get; separate from area.ts so no import cycle forms. */
import type { Db } from '../../db/database';
import type { AppConfig } from '../infra/config';
import type { Clock } from '../infra/clock';
import { asSystem, bound, type Context } from '../infra/area';
import * as repository from './repository/shares';
import type { ThrottleServices } from '../throttle';
import type { SettingsServices } from '../settings';
import type { MailServices } from '../mail';
import type { FinancesServices } from '../finances';
import type { SetsServices } from '../sets';
import type { PartsServices } from '../parts';
import type { MinifigsServices } from '../minifigs';
import type { WantedServices } from '../wanted';
import type { InventoryServices } from '../inventory';
import type { CollectionServices } from '../collection';
import type { CatalogServices } from '../catalog';

export interface SharesDependencies {
  clock: Clock;
  config: Readonly<AppConfig>;
  db: Db;
  throttle: ThrottleServices;
  settings: SettingsServices;
  mail: MailServices;
  finances: FinancesServices;
  sets: SetsServices;
  parts: PartsServices;
  minifigs: MinifigsServices;
  wanted: WantedServices;
  inventory: InventoryServices;
  /** Reads only: the purchases of a shown set and the facts of a wanted one. */
  collection: Pick<CollectionServices, 'setAcquisitionsForSet'>;
  catalog: Pick<CatalogServices, 'catalogFacts'>;
}

// The guest has no account the row security could follow: the token or the session finds the share, through the
// owner's functions of migration 0220 (one hash or share per call); the web system role holds no share table.
const GUEST = 'Shares: the guest is found by the hash of a token or session';
export const access = (db: Db) => ({
  repository: {
    sharesOf: bound(db)(repository.sharesOf),
    accessLogOf: bound(db)(repository.accessLogOf),
    activeShares: bound(db)(repository.activeShares),
    dropEnded: bound(db)(repository.dropEnded),
    insertShare: bound(db)(repository.insertShare),
    shareOf: bound(db)(repository.shareOf),
    deleteShare: bound(db)(repository.deleteShare),
    setExpiry: bound(db)(repository.setExpiry),
    setToken: bound(db)(repository.setToken),
    revoke: bound(db)(repository.revoke),
  },
  guestRepository: {
    shareByToken: asSystem(db, GUEST, repository.shareByToken),
    claimShare: asSystem(db, GUEST, repository.claimShare),
    putCode: asSystem(db, GUEST, repository.putCode),
    attemptCode: asSystem(db, GUEST, repository.attemptCode),
    dropCode: asSystem(db, GUEST, repository.dropCode),
    insertSession: asSystem(db, GUEST, repository.insertSession),
    sessionByHash: asSystem(db, GUEST, repository.sessionByHash),
    touchSession: asSystem(db, GUEST, repository.touchSession),
    deleteSession: asSystem(db, GUEST, repository.deleteSession),
    logAccess: asSystem(db, GUEST, repository.logAccess),
    grantImages: asSystem(db, GUEST, repository.grantImages),
    imageGranted: asSystem(db, GUEST, repository.imageGranted),
  },
});
export type SharesContext = Context<SharesDependencies, ReturnType<typeof access>>;
export { GUEST as GUEST_FRAME };
