/** The one place where areas and clients arise from one database access; the entry point holds the
 * result and passes it on, so there is no process store. */
import path from 'node:path';
import { createJobs, type JobKindRegistration, type JobKind } from '../src/jobQueue';
import { dbConfigFromEnvironment, createDb, type Db, type DbInterface } from '../db/database';
import { createSets } from '../src/sets';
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
import { createForeignSources, type Sources } from '../src/externalSources';
import { createSettings } from '../src/settings';
import { createThrottle } from '../src/throttle';
import { createDevices } from '../src/devices';
import { config, type AppConfig } from '../src/infra/config';
import { systemClock, type Clock } from '../src/infra/clock';
import type { Services } from '../src/services';
import * as accountRead from '../src/account/readPort';
import * as householdRead from '../src/household/readPort';
import * as inventoryRead from '../src/inventory/readPort';
import * as setsRead from '../src/sets/readPort';
import * as catalogRead from '../src/catalog/readPort';
import * as wantedRead from '../src/wanted/readPort';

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
type Assigned = Components & { config: Readonly<AppConfig>; clock: Clock };

// The catalog import runs in a process of its own; its entry point lives in the build under jobs/.
const IMPORT_PROCESS = path.join(__dirname, '..', 'jobs', 'csvImportWorker.js');

/** Bottom to top, each area with the lower services it needs; upward only through events
 * (e.g. atSetImageLoaded), so there is no late binding. */
export function buildServices(db: Db, components: Components = {}): Services {
  const d = buildAreas(db, {
    ...components,
    config: components.config ?? config(),
    clock: components.clock ?? systemClock,
  });
  registerJobKinds(d);
  return d;
}

/** Every declared kind (JobPayloads): the compiler requires each here, startup checks their registration. */
export const DECLARED_KINDS: Record<JobKind, true> = {
  account_files: true,
  brickset: true,
  catalog_followup: true,
  cleanup: true,
  cleanup_daily: true,
  csv_import: true,
  csv_sync: true,
  exchange_rates: true,
  followup: true,
  image_demand: true,
  image_followup: true,
  images: true,
  images_reload: true,
  instruction_pdf: true,
  instructions: true,
  parts_summary: true,
  pdf: true,
  price_refresh: true,
  prices: true,
  revocation_list: true,
  rework: true,
  sign_in_notices: true,
  voucher_balances: true,
};

export class JobKindNotRegistered extends Error {}

/** The queue knows no kinds; every area registers its own. */
function registerJobKinds(d: Services): void {
  const kinds: JobKindRegistration[] = [
    ...d.images.jobKinds(),
    ...d.account.jobKinds(),
    ...d.instructions.jobKinds(),
    ...d.catalogSync.jobKinds(IMPORT_PROCESS),
    ...d.finances.jobKinds(),
    ...d.sets.jobKinds(),
    ...d.collection.jobKinds(),
    ...d.parts.jobKinds(),
    ...d.vouchers.jobKinds(),
    ...d.management.jobKinds(),
  ];
  for (const a of kinds) d.jobQueue.registerKind(a);
  const registered = new Set(d.jobQueue.registeredKinds().map(a => a.kind));
  const isMissing = Object.keys(DECLARED_KINDS).filter(a => !registered.has(a as JobKind));
  if (isMissing.length) throw new JobKindNotRegistered(`job kinds not registered: ${isMissing.join(', ')}`);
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

/** The areas up to the catalog: they only need each other and the access. */
function buildFoundation(db: Db, { imageWorker, sources, config, clock }: Assigned, show: Show) {
  const throttle = createThrottle({ db, clock }, show('throttle'));
  const settings = createSettings({ db, clock, throttle, readContract: householdRead }, show('settings'));
  const mail = createMail({ clock, settings, config }, show('mail'));
  const { jobQueue, jobTracking, jobState, jobAdmin } = createJobs(
    { db, clock, settings, readContract: accountRead },
    show,
  );
  const household = createHousehold(
    { db, clock, settings, readContract: { ...accountRead, ...inventoryRead } },
    show('household'),
  );
  const devices = createDevices({ db, clock, config, jobQueue, jobState, readContract: accountRead }, show('devices'));
  const factors = createFactors({ db, clock, config, settings }, show('factors'));
  const { account, login, registration, accountAdmin, accesses } = createAccount(
    { db, clock, config, settings, jobQueue, household, mail, throttle, devices, factors, endShares: endAllShares },
    show,
  );
  const profile = createProfile({ db, clock, config, settings, account, mail }, show('profile'));
  const idempotency = createIdempotency({ db, clock }, show('idempotency'));
  const externalSources = createForeignSources(
    { db, clock, settings, jobQueue, jobState, spare: sources },
    show('externalSources'),
  );
  const { images, imageMisses } = createImages(
    {
      db,
      clock,
      config,
      jobQueue,
      jobState,
      household,
      externalSources,
      imageWorker,
      readContract: { ...wantedRead, CDN_FOR_IMAGE_MASTER: catalogRead.CDN_FOR_IMAGE_MASTER },
    },
    show,
  );
  const { catalog, bricklink, catalogPieces } = createCatalog(
    { db, clock, settings, household, externalSources, images, readContract: { ...inventoryRead, ...setsRead } },
    show,
  );
  const catalogSync = createCatalogSync(
    {
      db,
      clock,
      settings,
      jobQueue,
      jobState,
      externalSources,
      images,
      imageMisses,
      catalog,
      bricklink,
      catalogPieces,
      readContract: { ...inventoryRead, ...wantedRead },
    },
    show('catalogSync'),
  );
  const instructions = createInstructions(
    {
      db,
      clock,
      jobQueue,
      jobTracking,
      externalSources,
      throttle,
      catalog,
      catalogPieces,
      catalogSync,
      readContract: inventoryRead,
    },
    show('instructions'),
  );
  // The entry on the set is made by the catalog sync (higher); it listens to the images instead of them calling it.
  images.atSetImageLoaded((sn, source) => catalogSync.enterSetImageLocal(sn, source));
  return {
    throttle,
    settings: settings,
    mail,
    jobQueue,
    jobTracking,
    jobState,
    jobAdmin,
    household,
    devices,
    factors,
    account,
    login,
    registration,
    accountAdmin,
    accesses,
    profile,
    idempotency,
    externalSources,
    images,
    imageMisses,
    catalog,
    bricklink,
    catalogPieces,
    catalogSync,
    instructions,
  };
}

type Foundation = ReturnType<typeof buildFoundation>;

function buildAreas(db: Db, components: Assigned): Services {
  const show = inspectIn(components.contexts);
  const foundation = buildFoundation(db, components, show);
  const holdings = buildHoldings(db, foundation, components, show);
  const items = buildItems(db, { ...foundation, ...holdings }, components, show);
  const top = buildTop(db, { ...foundation, ...holdings, ...items }, components, show);
  return { ...foundation, ...holdings, ...items, ...top, config: components.config, clock: components.clock };
}

/** Finances and the inventory: the valuation and the tables every item area builds on. */
function buildHoldings(db: Db, f: Foundation, { config, clock }: Assigned, show: Show) {
  const { settings, mail, jobQueue, jobState, household, account, externalSources, catalog, bricklink } = f;
  const { catalogSync } = f;
  // The finances read the inventory and the wanted list through the owners' own repositories.
  const financeReadModel = (d: DbInterface) => ({ ...inventoryFinanceReadModel(d), ...wantedFinanceReadModel(d) });
  const { finances, priceAlerts } = createFinances(
    {
      db,
      clock,
      config,
      settings,
      jobQueue,
      jobState,
      household,
      catalog,
      bricklink,
      externalSources,
      mail,
      readModel: financeReadModel,
    },
    show,
  );
  const { inventory, storageLocations, inventoryTrash } = createInventory(
    {
      db,
      clock,
      settings,
      household,
      account,
      catalog,
      bricklink,
      catalogSync,
      finances,
      readContract: { ...inventoryRead, ...setsRead },
    },
    show,
  );
  return { finances, priceAlerts, inventory, storageLocations, inventoryTrash };
}

type Holdings = ReturnType<typeof buildHoldings>;

/** Sets, parts and figures over the inventory. */
function buildItems(db: Db, f: Foundation & Holdings, { config, clock }: Assigned, show: Show) {
  const { settings, jobQueue, jobState, jobTracking, household, account, externalSources, images } = f;
  const { catalog, bricklink, catalogPieces, catalogSync, instructions } = f;
  const { finances, priceAlerts, inventory, storageLocations, inventoryTrash } = f;
  const { sets, setCsvImport, setPrices, setInstructions } = createSets(
    {
      db,
      clock,
      config,
      catalog,
      bricklink,
      catalogPieces,
      catalogSync,
      instructions,
      externalSources,
      images,
      finances,
      priceAlerts,
      household,
      jobQueue,
      jobState,
      jobTracking,
      inventory,
      storageLocations,
      inventoryTrash,
      settings,
      account,
      readContract: wantedRead,
    },
    show,
  );
  const parts = createParts(
    {
      db,
      clock,
      settings,
      jobQueue,
      household,
      catalog,
      bricklink,
      catalogPieces,
      catalogSync,
      externalSources,
      finances,
      inventory,
      storageLocations,
    },
    show('parts'),
  );
  const minifigs = createMinifigs(
    {
      db,
      clock,
      settings,
      household,
      catalog,
      bricklink,
      catalogPieces,
      catalogSync,
      externalSources,
      jobQueue,
      finances,
      inventory,
      storageLocations,
    },
    show('minifigs'),
  );
  return { sets, setCsvImport, setPrices, setInstructions, parts, minifigs };
}

/** The wanted list, vouchers, the collection, administration and shares on top. */
function buildTop(db: Db, f: Foundation & Holdings & ReturnType<typeof buildItems>, a: Assigned, show: Show) {
  const { config, clock } = a;
  const { throttle, settings, mail, jobQueue, jobState, jobTracking, jobAdmin, household, factors } = f;
  const { account, accountAdmin, idempotency, externalSources, images, imageMisses } = f;
  const { catalog, bricklink, catalogSync, instructions } = f;
  const { finances, priceAlerts, inventory, inventoryTrash, sets, setCsvImport, parts, minifigs } = f;
  const wanted = createWanted(
    { db, clock, settings, household, catalog, bricklink, externalSources, images, finances, priceAlerts, sets },
    show('wanted'),
  );
  // The wanted list sits above the sets; it moves its rows when a set number moves.
  sets.atAccountRenumbered((d, uid, from, to) => wanted.over(d).renumberWanted(uid, from, to));
  const vouchers = createVouchers(
    { db, clock, settings, accountAdmin, externalSources, throttle, jobQueue },
    show('vouchers'),
  );
  const collection = createCollection(
    {
      db,
      clock,
      household,
      jobQueue,
      jobTracking,
      catalog,
      bricklink,
      finances,
      priceAlerts,
      inventory,
      inventoryTrash,
      sets,
      setCsvImport,
      parts,
      minifigs,
      wanted,
    },
    show('collection'),
  );
  const { management, instanceSetup } = createManagement(
    {
      db,
      clock,
      settings: settings,
      jobQueue,
      jobState,
      jobAdmin,
      factors,
      account,
      accountAdmin,
      idempotency,
      catalog,
      bricklink,
      catalogSync,
      instructions,
      externalSources,
      images,
      imageMisses,
      finances,
      priceAlerts,
      inventory,
      inventoryTrash,
      sets,
      wanted,
      vouchers,
      mail,
    },
    show,
  );
  // What a share's guest reads: the owner's areas, never written through (src/shares/views/views.ts).
  const reads = { finances, sets, parts, minifigs, wanted, inventory, collection, catalog };
  const { shares, guestViews } = createShares({ db, clock, config, throttle, settings, mail, ...reads }, show);
  return { wanted, vouchers, collection, management, instanceSetup, shares, guestViews };
}

/** Wired access; the first start creates the first account through the services built on it. */
export function wireProcess(): { db: Db; services: Services } {
  const finished: { d: Services | null } = { d: null };
  const k = config();
  const db = createDb(dbConfigFromEnvironment(k), {
    firstStart: async () => {
      if (!finished.d) throw new Error('first start before the wiring');
      await finished.d.registration.createStartAdmin();
    },
  });
  finished.d = buildServices(db, { config: k });
  return { db, services: finished.d };
}
