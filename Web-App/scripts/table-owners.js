// Which area owns which table (docs/architecture.md, "Tabellen und Besitzer"), read by
// scripts/check-table-owners.js in `npm run deps`. Only the owner writes; others read through its
// service or its readPort.ts. Every table of db/schema-snapshot.sql must appear here exactly once.

/** @type {Record<string, string[]>} */
const OWNERS = {
  db: ['schema_migrations'],
  'src/infra': ['app_logs'],
  'src/throttle': ['rate_limit_attempts', 'api_budget'],
  'src/settings': ['global_settings', 'user_settings'],
  'src/jobQueue': ['jobs', 'job_exclusive_locks', 'job_pauses', 'job_types', 'import_status', 'run_state'],
  'src/externalSources': ['api_calls', 'api_cadence'],
  'src/household': ['account_link_invites', 'account_links', 'household_former_links'],
  'src/devices': [
    'device_nonces',
    'device_keys',
    'step_up_challenges',
    'step_up_approvals',
    'request_keys',
    'request_proof_nonces',
  ],
  'src/factors': ['passkeys', 'webauthn_challenges', 'second_factor', 'second_factor_codes'],
  'src/account': [
    'api_tokens',
    'api_tokens_consumed',
    'qr_login_tokens',
    'user_sessions',
    'users',
    'admin_takeovers',
    'admin_log',
    'known_devices',
    'sign_in_notices',
  ],
  'src/images': ['image_misses', 'image_wanted'],
  'src/idempotency': ['idempotency'],
  'src/catalog': [
    'bl_mapping',
    'bl_mapping_custom',
    'catalog_cache',
    'minifig_custom',
    'minifig_parts_cache',
    'minifigs_catalog',
    'part_catalog',
    'part_color_catalog',
    'rb_colors',
    'rb_inventories',
    'rb_inventory_minifigs',
    'rb_inventory_parts',
    'rb_part_categories',
    'rb_parts',
    'rb_sets',
    'rb_themes',
    'set_catalog',
    'set_minifigs',
    'set_parts',
    'subsets_cache',
    'part_custom',
    'part_color_custom',
  ],
  'src/instructions': ['shared_instructions'],
  'src/finances': [
    'minifig_price_cache',
    'minifig_price_history',
    'part_price_cache',
    'part_price_history',
    'price_alerts',
    'price_cache',
    'price_history',
    'exchange_rates',
  ],
  'src/inventory': [
    'minifig_acquisitions',
    'minifigs',
    'trash',
    'part_acquisitions',
    'parts',
    'set_acquisitions',
    'sets',
    'storage_locations',
  ],
  'src/sets': ['instructions', 'set_aliases', 'barcode_sets'],
  'src/parts': ['parts_catalog_pending', 'parts_summary', 'parts_summary_state', 'parts_version_user'],
  'src/wanted': ['wanted'],
  'src/vouchers': ['voucher_balance_throttle', 'vouchers', 'pdf_tickets'],
  'src/shares': ['shares', 'share_codes', 'share_sessions', 'share_access_log'],
};

/**
 * Reads of a foreign table outside the owner's readPort.ts that stay for now: `file` reads `tables`
 * directly, `reason` says why no service or read port serves it yet. The list only shrinks: an entry
 * that no longer matches a read fails, and so does a list longer than READ_EXCEPTIONS_MAX; whoever
 * removes an entry lowers the number.
 * @type {{ file: string, tables: string[], reason: string }[]}
 */
const READ_EXCEPTIONS = [
  {
    file: 'db/schemaStart.ts',
    tables: ['global_settings'],
    reason: 'schema infrastructure: checks the entry time zone before any area exists',
  },
  {
    file: 'src/catalogSync/repository/csvCatalog.ts',
    tables: ['bl_mapping', 'rb_colors', 'rb_inventory_parts', 'rb_parts', 'rb_sets'],
    reason: 'joins rows of src/catalog into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/catalogSync/repository/imageState.ts',
    tables: ['image_misses', 'minifigs_catalog', 'part_color_catalog', 'rb_sets', 'set_catalog'],
    reason:
      'joins rows of src/catalog, src/images into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/catalogSync/repository/partsEnrichment.ts',
    tables: [
      'bl_mapping',
      'minifigs_catalog',
      'part_color_catalog',
      'rb_inventories',
      'rb_inventory_parts',
      'set_catalog',
    ],
    reason: 'joins rows of src/catalog into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/catalogSync/repository/setContent.ts',
    tables: ['bl_mapping'],
    reason: 'joins rows of src/catalog into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/finances/repository/priceAlerts.ts',
    tables: ['rb_sets', 'set_catalog', 'user_settings', 'users'],
    reason:
      'joins rows of src/account, src/catalog, src/settings into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/finances/repository/priceCache.ts',
    tables: ['rb_colors'],
    reason: 'joins rows of src/catalog into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/finances/repository/valuation.ts',
    tables: ['catalog_cache'],
    reason: 'joins rows of src/catalog into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/images/repository/imageMasterCdn.ts',
    tables: ['minifigs_catalog', 'part_color_catalog', 'set_catalog'],
    reason: 'sits below src/catalog: the fragment must come in through its readContract.ts, not written yet',
  },
  {
    file: 'src/instructions/repository/instructions.ts',
    tables: ['jobs'],
    reason: 'joins rows of src/jobQueue into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/inventory/repository/financeReadModel.ts',
    tables: ['set_catalog'],
    reason: 'joins rows of src/catalog into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/inventory/repository/inventoryExport.ts',
    tables: ['bl_mapping', 'bl_mapping_custom'],
    reason: 'joins rows of src/catalog into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/inventory/repository/metrics.ts',
    tables: ['shared_instructions'],
    reason: 'joins rows of src/instructions into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/inventory/repository/shared.ts',
    tables: ['set_catalog', 'set_parts'],
    reason: 'joins rows of src/catalog into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/inventory/repository/storageLocation.ts',
    tables: ['users'],
    reason: 'joins rows of src/account into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/inventory/repository/trash.ts',
    tables: ['rb_colors', 'rb_sets'],
    reason: 'joins rows of src/catalog into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/minifigs/repository/manualMinifigs.ts',
    tables: ['minifig_acquisitions', 'minifigs'],
    reason: 'joins rows of src/inventory into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/minifigs/repository/minifigParts.ts',
    tables: ['bl_mapping', 'rb_colors', 'rb_inventory_parts', 'rb_parts', 'set_minifigs'],
    reason: 'joins rows of src/catalog into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/minifigs/repository/minifigsList.ts',
    tables: ['minifig_acquisitions', 'minifigs'],
    reason: 'joins rows of src/inventory into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/parts/repository/manualParts.ts',
    tables: ['part_acquisitions', 'parts', 'rb_colors'],
    reason:
      'joins rows of src/catalog, src/inventory into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/parts/repository/partColor.ts',
    tables: ['parts', 'rb_colors'],
    reason:
      'joins rows of src/catalog, src/inventory into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/parts/repository/partsHoldings.ts',
    tables: ['minifigs', 'part_acquisitions', 'parts'],
    reason: 'joins rows of src/inventory into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/parts/repository/partsList.ts',
    tables: [
      'bl_mapping',
      'part_acquisitions',
      'parts',
      'rb_colors',
      'rb_inventory_parts',
      'rb_part_categories',
      'rb_parts',
    ],
    reason:
      'joins rows of src/catalog, src/inventory into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/parts/repository/summary.ts',
    tables: ['parts'],
    reason: 'joins rows of src/inventory into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/sets/repository/move.ts',
    tables: ['set_acquisitions', 'sets'],
    reason: 'joins rows of src/inventory into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/sets/repository/setDetail.ts',
    tables: [
      'bl_mapping',
      'catalog_cache',
      'minifigs_catalog',
      'rb_colors',
      'rb_inventories',
      'rb_inventory_minifigs',
      'rb_inventory_parts',
      'rb_parts',
      'rb_sets',
      'rb_themes',
      'set_catalog',
      'sets',
    ],
    reason:
      'joins rows of src/catalog, src/inventory into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/sets/repository/sets.ts',
    tables: ['rb_sets', 'rb_themes', 'set_acquisitions', 'set_catalog', 'sets', 'shared_instructions'],
    reason:
      'joins rows of src/catalog, src/instructions, src/inventory into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/wanted/repository/wanted.ts',
    tables: ['price_alerts', 'price_cache', 'rb_sets', 'set_catalog'],
    reason:
      'joins rows of src/catalog, src/finances into its own statement; not yet through the readPort.ts of the owner',
  },
  {
    file: 'src/wanted/repository/wantedList.ts',
    tables: [
      'bl_mapping',
      'bl_mapping_custom',
      'minifigs_catalog',
      'part_catalog',
      'part_color_catalog',
      'rb_colors',
      'rb_parts',
      'rb_sets',
      'set_catalog',
    ],
    reason: 'joins rows of src/catalog into its own statement; not yet through the readPort.ts of the owner',
  },
];
const READ_EXCEPTIONS_MAX = 29;

/**
 * Writes whose table name is a variable: `tables` lists every table the variable may name, all of
 * them owned by the file's area.
 * @type {{ file: string, tables: string[], reason: string }[]}
 */
const DYNAMIC_WRITES = [
  {
    file: 'src/catalog/repository/csvSwap.ts',
    tables: [
      'rb_colors',
      'rb_part_categories',
      'rb_parts',
      'rb_sets',
      'rb_inventories',
      'rb_themes',
      'rb_inventory_minifigs',
      'rb_inventory_parts',
    ],
    reason: 'the CSV swap fills a shadow table and replaces the target; CSV_TABLES limits the names',
  },
  {
    file: 'src/catalog/repository/catalogImages.ts',
    tables: ['part_color_catalog', 'minifigs_catalog', 'set_catalog'],
    reason: 'an unrecoverable image is cleared in every catalog with an image column (CATALOGS_WITH_IMAGE)',
  },
  {
    file: 'src/inventory/repository/trash.ts',
    tables: ['sets', 'parts', 'minifigs', 'set_acquisitions', 'part_acquisitions', 'minifig_acquisitions'],
    reason: 'restoring writes the rows back into the tables the entry came from (TABLES)',
  },
];

/**
 * Writes to a foreign table that cannot go through the owner. Only the schema infrastructure may
 * stand here: it runs before any area exists and must not import one.
 * @type {{ file: string, tables: string[], reason: string }[]}
 */
const WRITE_EXCEPTIONS = [
  {
    file: 'db/schemaStart.ts',
    tables: ['global_settings'],
    reason:
      'the entry time zone for the trigger acquisition_day() is written with the migration or system role right after the migrations',
  },
];

const WRITE_EXCEPTIONS_MAX = 1;

module.exports = {
  OWNERS,
  READ_EXCEPTIONS,
  READ_EXCEPTIONS_MAX,
  DYNAMIC_WRITES,
  WRITE_EXCEPTIONS,
  WRITE_EXCEPTIONS_MAX,
};
