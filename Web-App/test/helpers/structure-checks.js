/**
 * Test files whose reading of source text is structure, not behavior: files, dependencies, layers,
 * configuration and bans over the whole tree. A check that asks what code does belongs in a test that
 * runs it; ratchets.test.js counts every other reading case. Analogous to StructureChecks.kt.
 */
const STRUCTURE_FILES = {
  'ratchets.test.js': 'ratchets and bans over the whole tree',
  'layers.test.js': 'layer and import rules',
  'architecture-doc.test.js': 'docs/architecture.md against LEVELS and the code',
  'module-layout.test.js': 'module and folder layout, what reaches the container',
  'require-exports.test.js': 'tests load only modules that exist in dist/',
  'one-router-per-path.test.js': 'one router per mount point',
  'build-tooling.test.js': 'build scripts, package.json, Dockerfile, compose and CI configuration',
  'jobs-typescript.test.js': 'build of jobs/ and its export form',
  'dockerfile.test.js': 'the Dockerfile',
  'start-bans.test.js': 'the start script in package.json',
  'version.test.js': 'package.json carries no install script',
  'pdfjs-version.test.js': 'PDF.js version in package.json, lockfile and the delivered files',
  'design-transcript.test.js': 'the generated stylesheet against shared/design-tokens.json',
  'contract-frontend-types.test.js': 'generated types and literal api() paths',
  'changelog-index.test.js': 'the changelog files and their index',
  'quick-start-docs.test.js': 'the docs name existing paths and tests',
  'dead-code.test.js': 'every function and export has a caller',
  'names-unique.test.js': 'one function name means one thing',
  'sql-cores.test.js': 'no SQL statement lives in two files',
  'class-name.test.js': 'every CSS class styles something or is a handle',
  'dom-ids.test.js': 'element IDs against index.html, modules against the bundle graph',
  'frontend-api-paths.test.js': 'API paths of the UI against the route table',
  'webapp-endpoints.test.js': 'addresses of the web app against the route table',
  'api-inventory.test.js': 'every endpoint has a classification',
  'api-uis.test.js': 'route table of both API surfaces and the compose health check',
  'i18n.test.js': 'the language files against each other and the stylesheet of the brick theme',
  'i18n-calls.test.js': 'called language keys against the dictionary',
  'i18n-duplicates.test.js': 'duplicate keys in the language files',
  'build-sync.test.js': 'both language files are maintained',
  'markup-and-language-text.test.js': 'fallback texts in index.html against the language files',
  'menu-icons.test.js': 'menu entries and icons in the markup',
  'asset-version.test.js': 'every ?v= reference in index.html carries the package version',
  'eigenbruecken.test.js': 'tests read existing files and clear the image queue first',
  'silent-cuts.test.js': 'snippets with only negative assertions are secured',
  'set-number-corpus.test.js': 'every case of the shared corpus file has a rationale',
  'one-login.test.js': 'ban: handlers do not read the session, routers bring no guard',
  'plaintext-ui.test.js': 'ban on fixed texts in the UI',
  'write-operation-not-mute.test.js': 'ban on silent catches on write operations',
  'entry-not-still.test.js': 'ban on silent catches on acquisitions',
  'images-via-proxy.test.js': 'ban on image fields without imgUrl()/fullUrl()',
  'farbwerte-escapen.test.js': 'ban on colour values in markup without escHex',
  'frontend-escaping.test.js': 'bans on unchecked URLs, handlers and texts in markup',
  'csp-actions.test.js': 'bans on inline handlers, inline styles and eval; icons and fonts in the tree',
  'actions-protection.test.js': 'every handler is listed, every dangerous action carries genuine()',
  'scale.test.js': 'every font size takes a step of the scale',
  'number-pad.test.js': 'every number field carries its inputmode',
  'frontend-components.test.js': 'detail rows and loading indicators only via their component',
  'button-occupied.test.js': 'every buttonBusy() call passes a label',
  'money-format.test.js': 'every fmtN call names the currency',
  'clients-render-only.test.js': 'ban on money sums in the web app',
  'hardening-block1.test.js': 'ban on tokens in addresses, every price query names the currency',
  'one-error-language.test.js': 'ban on fixed error sentences in routes',
  'auth-parity.test.js': 'one password check and one brute-force counter',
  'email-verify.test.js': 'email verification lives in one place',
  'import-log.test.js': 'one builder for the import log line',
  'inventory-supplement-db.test.js': 'the inventory lookup lives in one place',
  'price-write-route-db.test.js': 'the price write rule lives in one place',
  'purchase-addresses.test.js': 'the price comparison address lives in one place',
  'set-change-owner-db.test.js': 'the last entry is written in one place',
  'set-number-write-weise-db.test.js': 'the set number spelling is computed in one place',
  'spare-part-one-reading.test.js': 'the spare part spellings are listed in one place',
  'qr-address.test.js': 'one source for QR code, mail button and reset links',
  'csv-import-db.test.js': 'the CSV download goes through the guarded fetch',
  'acquisition-condition-price-db.test.js': 'every market price fetch passes a condition',
  'schema-migrations-db.test.js': 'ban on column changes outside the migrations',
  'new-entry-state-db.test.js': 'ban on reading purchase price or condition from sets',
  'db-factory-db.test.js': 'db/database keeps no access of the process',
  'wanted-filter.test.js': 'sortings of the web app against those of the server',
  'stud-design.test.js': 'layers and tokens of the stud design in the stylesheets',
  'theme.test.js': 'the list of designs and the stylesheets before login',
  'mobile.test.js': 'mobile.css lives in media queries and loads after the themes',
  'menu-views.test.js': 'the height of the header bar in the stylesheet',
};

/** Single structure checks in files that otherwise check behavior: "file.test.js: test name" to reason. */
const STRUCTURE_CHECKS = {
  'media-auth.test.js: no static mount delivers files from the data directory': 'only PUBLIC_DIR is mounted statically',
  'media-auth.test.js: the placeholder lies outside of /images/': 'where the placeholder file lies and who names it',
  'parts-paging.test.js: all list images load lazily': 'rule over every image template',
  'img-proxy-v2.test.js: only the v2 address is built': 'ban on the old proxy addresses in both trees',
  'add-parallel-db.test.js: all capture paths use the same check': 'rule over every capture path',
  'bundle-smoke.test.js: index.html loads the bundle and the language file in the right order':
    'load order in index.html',
  'data-layout.test.js: no source writes the old paths any more': 'ban on the old data paths',
  'data-layout.test.js: there is no backward compatibility for the old paths any more': 'ban on the old data paths',
  'data-layout.test.js: daten-rechte creates the new directories': 'the daten-rechte service in compose.yaml',
  'detail-dialogs.test.js: the trash is the same size in every detail dialog': 'one size rule in the stylesheet',
  'detail-dialogs.test.js: the part/figure dialog has no second way out': 'exits of the dialog in the markup',
  'detail-dialogs.test.js: title and footer bar stick — and can do so': 'position rules in the stylesheet',
  'gift-menu-value-chart-ui.test.js: set without image: the same cube as in the tile':
    'two asset files (placeholder image, icon symbol) draw the same shape',
  'household.test.js: web app and app get the same endpoints': 'the route table names each household route once',
  'img-proxy.test.js: the cache cleanup run is a scheduled job': 'the job table lists the cleanup',
  'mail-language.test.js: 1. every mail function accepts the language': 'signature rule over every mail function',
  'manual-acq-refresh.test.js: no create path writes directly into an acquisition table':
    'ban on direct writes outside the acquisition service',
  'media-auth.test.js: the SQL migrations end up in the build': 'the build copies the migrations',
  'media-auth.test.js: data-self handlers take the element as the FIRST argument':
    'signature rule over every data-self handler',
  'pg-notify.test.js: no scheduler asks for triggers any more': 'ban on polling the trigger table',
  'progress-dialog-steps.test.js: every step in the progress dialog can also reach the browser':
    'steps of the dialog against the server events',
  'progress-dialog-steps.test.js: every addressed ps identifier also exists in the dialog':
    'identifiers against the markup',
  'progress-dialog-steps.test.js: no language key for the removed steps remains': 'language files against the steps',
  'rate-limit.test.js: no more hard-coded limit numbers in messages and labels': 'ban on fixed limit numbers in texts',
  'rate-limit.test.js: the call sites wait for the result': 'rule over every quota call site',
  'rate-limit.test.js: jobs with an external quota have a cross-process lock':
    'rule over every job with an external quota',
  'review-131.test.js: write endpoints without login carry a throttle': 'rule over every write endpoint without login',
  'set-condition-aggregate.test.js: exactly ONE condition resolution for single sets — setState':
    'the condition rule lives in one place',
  'set-condition-aggregate.test.js: the tiles do not compute the badges themselves':
    'ban on badge arithmetic in the tiles',
  'set-delete-and-quantity-db.test.js: the quantity multiplication is in all places': 'rule over every value sum',
  "set-value.test.js: guide_type is 'sold' everywhere, not 'stock'": 'ban on guide_type stock',
};

/**
 * Not source text: these files assert structure on configuration as its own tool reads it
 * (`docker compose config`, the workflows as parsed YAML) and run the scripts behind it.
 */
const TOOL_READ_FILES = {
  'workflow-location.test.js': 'the GitHub workflows and Dependabot, parsed',
  'workflow-tag.test.js': 'the gate script of docker-publish.yml, run; inputs.tag in the parsed workflow',
  'compose-hardening.test.js': 'hardening in compose.yaml via docker compose config',
  'compose-limits-key.test.js': 'limits and mounts via docker compose config, create-keys.sh run',
  'ca-root-compose.test.js': 'mounts via docker compose config, the Caddy start loop run',
  'secrets-set-up.test.js': 'secret files via docker compose config, setup-secrets.sh run',
};

module.exports = { STRUCTURE_FILES, STRUCTURE_CHECKS, TOOL_READ_FILES };
