// Layer and import rules of the server and the UI (npm run deps). A dependency that breaks one is
// rejected here instead of by a regex in a test; docs/architecture.md describes the layers.
const path = require('node:path');
const { LEVELS, FINANCE_LAYERS, ACCOUNT_LAYERS, ACCOUNT_KERNEL, SUB_AREAS } = require('./scripts/checks/layers');

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const areaPath = a => (a.endsWith('.ts') ? `^${esc(a)}$` : `^${esc(a)}/`);
const any = list => list.map(areaPath).join('|');
/** The UI layers are directories under public/js (scripts/build-frontend.js, TIERS). */
const tier = (...names) => `^public/js/(${names.join('|')})/`;

const SERVER = '^(src|routes|jobs|db|clients|startup)/|^server\\.ts$';
const EXPRESS = '(^|/)node_modules/(@types/)?express(-serve-static-core)?/';
const REPOSITORY = '^src/[^/]+/repository/';
/** Leaves without imports (row types, read contracts and models); repositories may read them. */
const LEAVES = '^src/([^/]+/(readContract|readModel|rows)|jobQueue/jobs)\\.ts$';
/** An area's published read port: SQL fragments over its own tables that higher repositories embed. */
const READ_PORT = '^src/[^/]+/readPort\\.ts$';
/** db/ is infrastructure only: pool, migration, transactions, row types and SQL helpers without a table. */
const DB_INFRASTRUCTURE =
  '^db/(accounts|cursor|database|db|foldedMigrations|likeSearch|maintainTable|migrate|pgNotify|pools|retry|rows|schemaStart|transaction|txLock|types)\\.ts$';

const levelRules = LEVELS.slice(0, -1).flatMap((level, i) =>
  level.map(area => ({
    name: `level:${area}`,
    comment: `${area} imports only areas of lower levels (LEVELS).`,
    severity: 'error',
    from: { path: areaPath(area) },
    to: { path: any(LEVELS.slice(i).flat().filter(a => a !== area)) },
  })),
);

const financeRules = FINANCE_LAYERS.slice(0, -1).map((layer, i) => ({
  name: `finance-layer:${layer}`,
  comment: 'A finance layer imports only layers below it (FINANCE_LAYERS).',
  severity: 'error',
  from: { path: `^src/finances/calculation/${layer}\\.ts$` },
  to: { path: `^src/finances/calculation/(${FINANCE_LAYERS.slice(i + 1).join('|')})\\.ts$` },
}));

const ACCOUNT_SUBS = `^src/account/(${ACCOUNT_LAYERS.join('|')})/`;
const ACCOUNT_KERNEL_FILES = `^src/account/((${ACCOUNT_KERNEL.join('|')})\\.ts$|repository/)`;

const accountRules = [
  ...ACCOUNT_LAYERS.slice(0, -1).map((sub, i) => ({
    name: `account-layer:${sub}`,
    comment: 'An account sub-area imports only sub-areas below it (ACCOUNT_LAYERS).',
    severity: 'error',
    from: { path: `^src/account/${sub}/` },
    to: { path: `^src/account/(${ACCOUNT_LAYERS.slice(i + 1).join('|')})/` },
  })),
  ...ACCOUNT_LAYERS.map(sub => ({
    name: `account-${sub}-only-via-index`,
    comment: `account/${sub} is a sub-area: the rest of the account area reaches it through its index.ts.`,
    severity: 'error',
    from: { pathNot: `^src/account/${sub}/` },
    to: { path: `^src/account/${sub}/(?!index\\.ts$)` },
  })),
  {
    name: 'account-kernel-below-sub-areas',
    comment: 'Every sub-area builds on the kernel; a kernel file reaching up into one closes a cycle.',
    severity: 'error',
    from: { path: ACCOUNT_KERNEL_FILES },
    to: { path: ACCOUNT_SUBS },
  },
  {
    name: 'account-sub-areas-reach-only-the-kernel',
    comment: 'The root above the kernel (area.ts, index.ts, side runs, jobs) assembles the sub-areas; they never import it.',
    severity: 'error',
    from: { path: ACCOUNT_SUBS },
    to: { path: '^src/account/[^/]+\\.ts$', pathNot: ACCOUNT_KERNEL_FILES },
  },
];

/** The sub-areas of SUB_AREAS (besides account): `src/<area>/<sub>/`, and every file in one but its index.ts. */
const SUB_AREA = `^src/(${Object.entries(SUB_AREAS)
  .map(([area, subs]) => `${esc(area.replace(/^src\//, ''))}/(${subs.join('|')})`)
  .join('|')})/`;
const SUB_AREA_INNER = `${SUB_AREA}(?!index\\.ts$)`;
const WITH_SUB_AREAS = `^(src/(${Object.keys(SUB_AREAS)
  .map(a => esc(a.replace(/^src\//, '')))
  .join('|')}))/`;

const subAreaRules = [
  {
    name: 'sub-area-only-via-index',
    comment: 'A sub-area (SUB_AREAS) is reached through its index.ts; its file cut stays its own business.',
    severity: 'error',
    from: { pathNot: '^src/[^/]+/[^/]+/' },
    to: { path: SUB_AREA_INNER },
  },
  {
    name: 'sub-area-to-sibling-via-index',
    comment: 'From another folder of the area (a sibling sub-area, repository/, http/) only through the index.ts.',
    severity: 'error',
    from: { path: '^(src/[^/]+/[^/]+)/' },
    to: { path: SUB_AREA_INNER, pathNot: '^$1/' },
  },
  {
    name: 'area-root-below-sub-areas',
    comment: 'Sub-areas build on the root (context, repositories, shared services); only area.ts and index.ts assemble them.',
    severity: 'error',
    from: { path: WITH_SUB_AREAS, pathNot: `${SUB_AREA}|^src/[^/]+/(area|index)\\.ts$` },
    to: { path: SUB_AREA },
  },
  {
    name: 'sub-area-not-to-assembly',
    comment: 'A sub-area never imports the area.ts or index.ts that assemble it; that would close a cycle.',
    severity: 'error',
    from: { path: `${WITH_SUB_AREAS}(${[...new Set(Object.values(SUB_AREAS).flat())].join('|')})/` },
    to: { path: '^$1/(area|index)\\.ts$' },
  },
];

const config = {
  forbidden: [
    ...levelRules,
    ...financeRules,
    ...accountRules,
    ...subAreaRules,
    {
      name: 'i18n-is-data',
      comment: 'The message catalogs are text only; whatever decides lives in src/infra/errorTexts.ts above them.',
      severity: 'error',
      from: { path: '^src/i18n/' },
      to: { path: SERVER, pathNot: '^src/i18n/' },
    },
    {
      name: 'infra-knows-no-domain',
      comment: 'infra is what every area builds on; a domain format it needed belongs to its owner (or src/contract).',
      severity: 'error',
      from: { path: '^src/infra/' },
      to: { path: '^(src|db|clients)/', pathNot: '^src/(infra|i18n)/' },
    },
    {
      name: 'no-circular',
      comment: 'A cycle makes the load order a gamble; a type cycle is the same entanglement.',
      severity: 'error',
      from: { path: `${SERVER}|^public/` },
      to: { circular: true },
    },
    {
      name: 'no-orphans',
      comment: 'A module without imports either way is dead; unused exports and files: scripts/checks/check-unused.js (knip).',
      severity: 'error',
      from: {
        orphan: true,
        // Loaded by index.html outside the bundle (docs/frontend.md).
        pathNot: ['\\.d\\.ts$', '^public/js/(theme-boot|logviewer)\\.js$'],
      },
      to: {},
    },
    {
      name: 'not-to-unresolvable',
      severity: 'error',
      from: { path: `${SERVER}|^public/js/` },
      to: { couldNotResolve: true, pathNot: '^(@simplewebauthn/server/helpers|csv-parse/sync|/vendor/.*)$' },
    },
    {
      name: 'no-late-require',
      comment: 'An import lets tsc check path and name; a late require() between own modules hides both.',
      severity: 'error',
      from: { path: SERVER },
      to: { dependencyTypes: ['require'], path: SERVER },
    },
    {
      name: 'inner-layers-not-to-routes',
      comment: 'Domain code needing a route pulls in the HTTP machinery; the function belongs lower.',
      severity: 'error',
      from: { path: '^(src|jobs|clients|db)/' },
      to: { path: '^routes/' },
    },
    {
      name: 'route-not-to-route',
      comment: 'A route importing a route drags its router along; shared code lives in src/<area>/.',
      severity: 'error',
      from: { path: '^routes/', pathNot: '^routes/(api/index|auth|api/settings)\\.ts$' },
      to: { path: '^routes/' },
    },
    {
      name: 'route-assembly',
      comment: 'Only the assemblies take their sub-routers: auth.ts its auth/, settings.ts settingsGlobal.ts.',
      severity: 'error',
      from: { path: '^routes/(auth|api/settings)\\.ts$' },
      to: { path: '^routes/', pathNot: '^routes/(auth/|api/settingsGlobal\\.ts$)' },
    },
    {
      name: 'routes-not-to-data-or-jobs',
      comment: 'Routes reach data, jobs and remote services through src/<area>/ services only.',
      severity: 'error',
      from: { path: '^routes/' },
      to: { path: '^(db|jobs|clients|startup)/' },
    },
    {
      name: 'not-to-jobs',
      comment: 'Background work is enqueued as a job (src/jobQueue); startup/wiring.ts sets up its execution.',
      severity: 'error',
      from: { path: '^(src|clients|db)/' },
      to: { path: '^jobs/' },
    },
    {
      name: 'jobs-not-to-db',
      comment: 'jobs/ reaches the database only through src/jobQueue and the domain services.',
      severity: 'error',
      from: { path: '^jobs/' },
      to: { path: '^(db|startup)/' },
    },
    {
      name: 'worker-knows-no-domain',
      severity: 'error',
      from: { path: '^jobs/job(Worker|Claim|Dispatch|Lease|Failure)\\.ts$' },
      to: { path: '^src/', pathNot: '^src/(jobQueue|infra)/' },
    },
    {
      name: 'startup-not-to-routes',
      comment: 'Only the app assembly (startup/app.ts) mounts routes.',
      severity: 'error',
      from: { path: '^startup/', pathNot: '^startup/app\\.ts$' },
      to: { path: '^routes/' },
    },
    {
      name: 'express-only-at-http-edge',
      comment: 'Services answer with an error kind; only src/http, src/<area>/http and the routes know Express.',
      severity: 'error',
      from: { path: '^(src|db|clients|jobs|startup)/', pathNot: '^(src/http/|src/[^/]+/http/|startup/app\\.ts$)' },
      to: { path: EXPRESS },
    },
    {
      name: 'routes-no-file-system',
      comment: 'Files belong to the service that owns them (e.g. a PDF job and its file); a route only answers.',
      severity: 'error',
      from: { path: '^routes/' },
      to: { dependencyTypes: ['core'], path: '^(node:)?fs(/promises)?$' },
    },
    {
      name: 'outer-layers-not-to-repositories',
      comment: 'Routes, jobs, clients and the startup take services, never the SQL of an area.',
      severity: 'error',
      from: { path: '^(routes|jobs|clients|startup)/|^server\\.ts$' },
      to: { path: REPOSITORY, dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'foreign-repository',
      comment: "An area's repository is its inside; other areas use its services.",
      severity: 'error',
      from: { path: '^src/([^/]+)/' },
      to: { path: REPOSITORY, pathNot: '^src/$1/', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'repository-knows-no-services',
      severity: 'error',
      from: { path: REPOSITORY },
      to: { path: '^src/', pathNot: `${REPOSITORY}|${LEAVES}|${READ_PORT}|^src/(infra|contract)/` },
    },
    {
      name: 'leaves-stay-leaves',
      comment: 'A repository may read a leaf only while the leaf depends on nothing.',
      severity: 'error',
      from: { path: LEAVES },
      to: { path: SERVER },
    },
    {
      name: 'area-only-via-index',
      comment: 'Another area is reached through its index.ts, so how an area cuts its files stays its business.',
      severity: 'error',
      from: { path: '^src/([^/]+)/' },
      to: { path: '^src/(?!infra/|contract/|http/|i18n/)[^/]+/(?!index\\.ts$|http/index\\.ts$|readModel\\.ts$|readPort\\.ts$).+', pathNot: '^src/$1/' },
    },
    {
      name: 'read-model-implemented-by-owner',
      comment:
        "A lower area's read model (src/<area>/readModel.ts) is its published port: only the owner of the tables implements it, in its repository.",
      severity: 'error',
      from: { path: '^src/([^/]+)/', pathNot: '^src/[^/]+/repository/financeReadModel\\.ts$' },
      to: { path: '^src/([^/]+)/readModel\\.ts$', pathNot: '^src/$1/' },
    },
    {
      name: 'read-port-is-sql-only',
      comment:
        'A read port is SQL over its own tables: it may embed lower ports and db/ helpers, never a service (startup/wiring.ts injects it below the owner).',
      severity: 'error',
      from: { path: READ_PORT },
      to: { path: SERVER, pathNot: `${READ_PORT}|${DB_INFRASTRUCTURE}|^src/(infra|contract)/` },
    },
    {
      name: 'db-is-infrastructure',
      comment:
        'Domain SQL lives with the owner of its tables (src/<area>/repository, src/<area>/readPort.ts); a new db/ module is infrastructure or it is in the wrong place.',
      severity: 'error',
      from: {},
      to: { path: '^db/', pathNot: `${DB_INFRASTRUCTURE}|^db/migrations/` },
    },
    {
      name: 'outer-only-via-index',
      comment:
        'Routes, jobs and the startup reach an area through index.ts, its HTTP side through http/index.ts. src/infra, src/http, src/contract and src/i18n are shared ground every layer imports file by file.',
      severity: 'error',
      from: { path: '^(routes|jobs|startup)/|^server\\.ts$' },
      to: { path: '^src/(?!infra/|contract/|http/|i18n/)[^/]+/(?!index\\.ts$|http/index\\.ts$|readPort\\.ts$).+' },
    },
    {
      name: 'http-side-only-from-outside',
      comment: 'A service importing an HTTP side depends on the request again.',
      severity: 'error',
      from: { path: '^(src|jobs|clients|db)/', pathNot: '^src/(http|[^/]+/http)/' },
      to: { path: '^src/(http|[^/]+/http)/' },
    },
    {
      name: 'src-http-knows-only-infra',
      severity: 'error',
      from: { path: '^src/http/' },
      to: { path: '^(src|db|clients|jobs)/', pathNot: '^src/(http|infra|contract)/' },
    },
    {
      name: 'clients-only-via-sources',
      comment: 'Key, quota and throttle of a remote service are attached in src/externalSources/sources.ts.',
      severity: 'error',
      from: { pathNot: '^(clients/|src/externalSources/sources\\.ts$)' },
      to: { path: '^clients/' },
    },
    {
      name: 'queue-knows-no-domain',
      comment: 'Kinds and payload shapes are registered by the areas; the queue stays generic.',
      severity: 'error',
      from: { path: '^src/jobQueue/' },
      to: { path: '^(src|clients)/', pathNot: '^src/(jobQueue|infra|settings)/' },
    },
    {
      name: 'ui-core-imports-no-view',
      comment: 'Core, generic modules and components call views via events.js or targets.js, not via import.',
      severity: 'error',
      from: { path: `^public/i18n\\.js$|${tier('core', 'generic', 'components')}` },
      to: { path: tier('views') },
    },
    {
      name: 'ui-core-imports-only-core',
      comment: 'Core modules are the base of every other tier; they import no generic module or component.',
      severity: 'error',
      from: { path: `^public/i18n\\.js$|${tier('core')}` },
      to: { path: tier('generic', 'components') },
    },
    {
      name: 'ui-generic-imports-no-component',
      comment: 'Generic modules know no domain widget; what needs one is a component.',
      severity: 'error',
      from: { path: tier('generic') },
      to: { path: tier('components') },
    },
    {
      name: 'ui-view-to-view',
      comment: 'A view imports only modules of its own directory; views notify each other via events.js or view-hooks.js.',
      severity: 'error',
      from: { path: '^public/js/views/([^/]+)/' },
      to: { path: '^public/js/views/', pathNot: '^public/js/views/$1/' },
    },
    {
      name: 'ui-no-entry-import',
      comment: 'Entries (main.js, *-entry.js, share-main.js) start a bundle or a chunk; a module importing one would run it twice.',
      severity: 'error',
      from: { path: tier('core', 'generic', 'components', 'views') },
      to: { path: '^public/js/[^/]+\\.js$' },
    },
    {
      name: 'ui-state-writers',
      comment:
        'Shared state changes in few places: views, entries and the components that own a piece of it (shell: settings and currency, login panels: gallery reset, detail fields: open set). Everyone else reads core/state.js.',
      severity: 'error',
      from: {
        pathNot: [
          '^public/js/core/state\\.js$',
          '^public/js/views/',
          '^public/js/[^/]+\\.js$',
          '^public/js/components/(app-shell|login-panels|detail-fields)\\.js$',
        ],
      },
      to: { path: '^public/js/core/state-store\\.js$' },
    },
    {
      name: 'ui-static-markup-importers',
      comment: 'Whatever adopts markup as our own lifts the guard on dangerous actions; only the registry and the template mount may.',
      severity: 'error',
      from: { pathNot: '^public/js/(core/registry|generic/templates)\\.js$' },
      to: { path: '^public/js/core/static-markup\\.js$' },
    },
    {
      name: 'ui-share-page-no-app-view',
      comment:
        "The guest page of a share stays a small bundle: its code page reaches no component or view; the owner's views come with guest-app.js, loaded as a chunk once the share is open.",
      severity: 'error',
      from: { path: '^public/js/share-main\\.js$' },
      to: { path: tier('components', 'views') },
    },
    {
      name: 'ui-app-no-guest-app',
      comment: "The guest's viewer belongs to the share page alone: the app's bundle never carries it.",
      severity: 'error',
      from: { path: '^public/js/', pathNot: '^public/js/share-main\\.js$' },
      to: { path: '^public/js/guest-app\\.js$' },
    },
  ],
  options: {
    parser: 'swc',
    // swc keeps type-only imports as edges; tsPreCompilationDeps would need the tsc API TypeScript 7 lacks.
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '^(dist|coverage|test)/|(app|share)\\.bundle\\.js$|^public/js/chunks/' },
    tsConfig: { fileName: path.join(__dirname, 'tsconfig.json') },
  },
};

module.exports = config;
