import { createJobs } from '../src/jobQueue';
import { dbConfigFromEnvironment, createDb, type Database, type DbInterface } from '../db/database';
import { createSets, restoreInstructions } from '../src/sets';
import { createHousehold } from '../src/household';
import { createMail } from '../src/mail';
import { createIdempotency } from '../src/idempotency';
import { createInventory, inventoryFinanceReadModel } from '../src/inventory';
import { createParts } from '../src/parts';
import { createMinifigs } from '../src/minifigs';
import { createWanted, wantedFinanceReadModel } from '../src/wanted';
import { createVouchers } from '../src/vouchers';
import { createCollection } from '../src/collection';
import { createManagement } from '../src/management';
import { createShares, endAllShares } from '../src/shares';
import { createCatalog } from '../src/catalog';
import { createCatalogSync } from '../src/catalogSync';
import { createInstructions } from '../src/instructions';
import { type ImageWorker, createImages } from '../src/images';
import { createFinances } from '../src/finances';
import { createAccount } from '../src/account';
import { createFactors } from '../src/factors';
import { createProfile } from '../src/profile';
import { createExternalSources, type Sources } from '../src/externalSources';
import { createSettings } from '../src/settings';
import { createThrottle } from '../src/throttle';
import { createDevices } from '../src/devices';
import { config, type AppConfig } from '../src/infra/config';
import { systemClock, type Clock } from '../src/infra/clock';
import type { Services } from '../src/services';
import * as accountRead from '../src/account/readPort';
import * as inventoryRead from '../src/inventory/readPort';
import * as setsRead from '../src/sets/readPort';
import * as catalogRead from '../src/catalog/readPort';
import * as wantedRead from '../src/wanted/readPort';
import { registerJobKinds } from './jobKinds';

export type { Services } from '../src/services';

/** What a test provides instead of the real thing: own image works, own external sources. */
interface Components {
  imageWorker?: ImageWorker;
  sources?: Partial<Sources>;
  /** Test helpers only: every factory stores its context here. */
  contexts?: Record<string, unknown>;
  config?: Readonly<AppConfig>;
  clock?: Clock;
}
/** What every area gets besides the services below it. */
interface Basis {
  db: Database;
  clock: Clock;
  config: Readonly<AppConfig>;
}

/** Bottom to top; upward only through events (e.g. onSetImageLoaded), so there is no late binding.
 * An area is handed every service built before it; which of them it may use, and which settings, is
 * what its own Dependencies type names (src/<area>/context.ts), so the list stands there alone.
 * @internal only tests read it */
export function buildServices(db: Database, components: Components = {}): Services {
  const basis = { db, clock: components.clock ?? systemClock, config: components.config ?? config() };
  const show = inspectIn(components.contexts);
  const lower = buildCatalog(basis, buildCore(basis, show), components, show);
  const d = { ...buildHoldings(basis, lower, show), config: basis.config, clock: basis.clock };
  registerJobKinds(d);
  return d;
}

type Show = ReturnType<typeof inspectIn>;

function inspectIn(contexts: Record<string, unknown> | undefined) {
  return (name: string) =>
    contexts
      ? (k: unknown) => {
          contexts[name] = k;
        }
      : undefined;
}

/** Settings, accounts and jobs: what every other area stands on. */
function buildCore(basis: Basis, show: Show) {
  const throttle = createThrottle(basis, show('throttle'));
  const settings = createSettings({ ...basis, throttle }, show('settings'));
  const mail = createMail({ ...basis, settings }, show('mail'));
  const jobs = createJobs({ ...basis, settings, readContract: accountRead }, show);
  const household = createHousehold(
    { ...basis, settings, readContract: { ...accountRead, ...inventoryRead } },
    show('household'),
  );
  const core = { throttle, settings, mail, household, ...jobs };
  const devices = createDevices({ ...basis, ...core }, show('devices'));
  const factors = createFactors({ ...basis, ...core }, show('factors'));
  const accounts = createAccount({ ...basis, ...core, devices, factors, endShares: endAllShares }, show);
  const profile = createProfile({ ...basis, ...core, ...accounts }, show('profile'));
  const idempotency = createIdempotency(basis, show('idempotency'));
  return { ...core, devices, factors, ...accounts, profile, idempotency };
}

/** Third parties, images, the catalog and the instructions: the same for every account. */
function buildCatalog(basis: Basis, core: ReturnType<typeof buildCore>, components: Components, show: Show) {
  const externalSources = createExternalSources(
    { ...basis, ...core, overrides: components.sources },
    show('externalSources'),
  );
  const images = createImages(
    {
      ...basis,
      ...core,
      externalSources,
      imageWorker: components.imageWorker,
      readContract: { ...wantedRead, CDN_FOR_IMAGE_MASTER: catalogRead.CDN_FOR_IMAGE_MASTER },
    },
    show,
  );
  const lower = { ...core, externalSources, ...images };
  const catalog = createCatalog({ ...basis, ...lower, readContract: { ...inventoryRead, ...setsRead } }, show);
  const catalogSync = createCatalogSync(
    { ...basis, ...lower, ...catalog, readContract: { ...inventoryRead, ...wantedRead } },
    show('catalogSync'),
  );
  const instructions = createInstructions(
    { ...basis, ...lower, ...catalog, catalogSync, readContract: inventoryRead },
    show('instructions'),
  );
  // The entry on the set is made by the catalog sync (higher); it listens to the images instead of them calling it.
  images.images.onSetImageLoaded((sn, source) => catalogSync.enterSetImageLocal(sn, source));
  return { ...lower, ...catalog, catalogSync, instructions };
}

/** What accounts own, and everything on top of it. */
function buildHoldings(basis: Basis, lower: ReturnType<typeof buildCatalog>, show: Show) {
  // The finances read the inventory and the wanted list through the owners' own repositories.
  const readModel = (d: DbInterface) => ({ ...inventoryFinanceReadModel(d), ...wantedFinanceReadModel(d) });
  const finances = createFinances({ ...basis, ...lower, readModel }, show);
  const inventory = createInventory(
    { ...basis, ...lower, ...finances, readContract: { ...inventoryRead, ...setsRead }, restoreInstructions },
    show,
  );
  const holdings = { ...lower, ...finances, ...inventory };
  const sets = createSets({ ...basis, ...holdings, readContract: wantedRead }, show);
  const parts = createParts({ ...basis, ...holdings }, show('parts'));
  const minifigs = createMinifigs({ ...basis, ...holdings }, show('minifigs'));
  const items = { ...holdings, ...sets, parts, minifigs };
  const wanted = createWanted({ ...basis, ...items }, show('wanted'));
  // The wanted list sits above the sets; it moves its rows when a set number moves.
  sets.sets.onAccountRenumbered((d, uid, from, to) => wanted.over(d).renumberWanted(uid, from, to));
  const vouchers = createVouchers({ ...basis, ...items }, show('vouchers'));
  const collection = createCollection({ ...basis, ...items, wanted }, show('collection'));
  const management = createManagement({ ...basis, ...items, wanted, vouchers }, show);
  // A share's guest reads the owner's areas and never writes through them (src/shares/views/views.ts).
  const shares = createShares({ ...basis, ...items, wanted, collection }, show);
  return { ...items, wanted, vouchers, collection, ...management, ...shares };
}

/** Wired access; the first start creates the first account through the services built on it. */
export function wireProcess(): { db: Database; services: Services } {
  const finished: { d: Services | null } = { d: null };
  const appConfig = config();
  const db = createDb(dbConfigFromEnvironment(appConfig), {
    firstStart: async () => {
      if (!finished.d) throw new Error('first start before the wiring');
      await finished.d.registration.createStartAdmin();
    },
  });
  finished.d = buildServices(db, { config: appConfig });
  return { db, services: finished.d };
}
