/**
 * The contract (src/contract/) covers every route under /api/v2 that
 * Express really knows, and docs/openapi-v2.json is its current state.
 * The routes come from the built routers (their stack), not from the
 * source text: whatever hangs there answers requests.
 *
 * Counter-checks (measured 31.10.2026):
 *   A  in docs/openapi-v2.json a field name (used_count) changed → red: “the
 *      checked-in openapi-v2.json is generated”
 *   B  the entry 'GET /api/v2/parts/stats' in src/contract/parts.ts
 *      renamed → red: “every route has a contract” names it
 *   C  an entry 'GET /api/v2/gibt-es-nicht' added → red: “no contract
 *      without a route”
 *   D  the same key in sets.ts and parts.ts → red: “no key
 *      twice” (the later one would silently overwrite the earlier one)
 *   E  (05.11.2026) `klein: true` removed from 'GET /api/v2/storage' → red:
 *      “every long list takes pages” names /api/v2/storage
 *   F  (15.11.2026) SetItem.added_at back to `.optional()` → red: “response fields are
 *      required …” (720 optional, 719 allowed); SetItem.acq_count back to `.nullable()`
 *      → red (701 nullable, 700 allowed)
 *   G  (15.11.2026, per file) BarcodeResponse.name back to `.nullable().optional()` → red:
 *      “sets: 40 optional, 39 allowed”
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const _req = require('../helpers/sources').buildAndRequire();
const { CONTRACT, AREAS } = _req('src/contract/index.js');
const { openapi } = _req('src/contract/openapi.js');

/** Method and full path of every route of a router, also in mounted routers.
 * @param {{ stack: { route?: { path: string, methods: object }, handle?: { stack?: unknown } }[] }} router
 * @param {string} basis
 * @returns {string[]}
 */
function routesOf(router, basis) {
  /** @type {string[]} */
  const out = [];
  for (const layer of router.stack) {
    if (layer.route)
      for (const m of Object.keys(layer.route.methods)) out.push(`${m.toUpperCase()} ${basis}${layer.route.path}`);
    else if (layer.handle?.stack)
      out.push(...routesOf(/** @type {Parameters<typeof routesOf>[0]} */ (layer.handle), basis));
  }
  return out;
}
const EXPRESS = [
  ...routesOf(require('../helpers/sources').routerFrom(_req, 'routes/api/index.js'), '/api/v2'),
  ...routesOf(require('../helpers/sources').routerFrom(_req, 'routes/auth.js'), '/api/v2/auth'),
  // Directly in server.ts: they answer before the routers are in place.
  'GET /api/v2/startup-status',
  'GET /api/v2/health',
  'GET /api/v2/health/live',
  'GET /api/v2/health/ready',
];

test('every route has a contract', () => {
  assert.ok(EXPRESS.length > 150, `only ${EXPRESS.length} routes found — does the search still match?`);
  assert.deepEqual(
    EXPRESS.filter(k => !Object.hasOwn(CONTRACT, k)),
    [],
  );
});

test('no contract without a route', () => {
  assert.deepEqual(
    Object.keys(CONTRACT).filter(k => !EXPRESS.includes(k)),
    [],
  );
});

test('no key twice', () => {
  const sum = Object.values(AREAS).reduce((n, b) => n + Object.keys(b.routes).length, 0);
  assert.equal(Object.keys(CONTRACT).length, sum);
});

test('every long list takes pages', () => {
  // A list without pages grows with the stock; `small` says that it does not.
  const o = openapi();
  /** @param {JsonSchema | undefined} s @returns {JsonSchema | undefined} */
  const schema = s => (s?.$ref ? o.components.schemas[s.$ref.split('/').pop()] : s);
  const without = [],
    limit = [];
  for (const [p, ops] of Object.entries(o.paths)) {
    const get = ops.get;
    if (!get) continue;
    const response = schema(get.responses[200].content['application/json']?.schema);
    const listen = Object.values(response?.properties ?? {}).filter(v => schema(v)?.type === 'array');
    const names = (get.parameters ?? []).map((/** @type {{ name: unknown }} */ x) => x.name);
    if (listen.length && !get['x-small'] && !names.includes('page_size')) without.push(p);
    if ((get.parameters ?? []).some((/** @type {JsonSchema} */ x) => x.name === 'limit' && !x.deprecated))
      limit.push(p);
  }
  assert.deepEqual(without, []);
  assert.deepEqual(limit, [], 'The page size is called page_size; limit is only deprecated');
});

/** The contract file of each area key (the keys are tags in openapi-v2.json). */
/** @type {Record<string, string>} */
const CONTRACT_FILE = {
  base: 'base',
  shared: 'shared',
  inventory: 'inventory',
  settings: 'settings',
  minifigs: 'minifigs',
  finances: 'finances',
  device: 'device',
  vouchers: 'vouchers',
  household: 'household',
  catalog: 'catalog',
  account: 'account',
  wanted: 'wanted',
  sets: 'sets',
  parts: 'parts',
  management: 'management',
  shares: 'shares',
};

/** The contract file of a schema: where its object is exported, otherwise the scope of the route that names it. */
function filePerSchema() {
  const file = new Map();
  for (const f of ['base', 'shared', ...Object.keys(AREAS)])
    for (const [n, w] of Object.entries(_req(`src/contract/${CONTRACT_FILE[f]}.js`)))
      if (!file.has(n) && w?._zod) file.set(n, f);
  for (const [b, m] of Object.entries(AREAS))
    for (const k of Object.keys(m.routes)) file.set(k.replace(/[^A-Za-z0-9]+/g, '_').replace(/_+$/, ''), b);
  return file;
}

/** An OpenAPI schema object or any node of the document: JSON of arbitrary shape. @typedef {Record<string, any>} JsonSchema */

/** Fields of the response schemas (everything a 200 reaches), per contract file: how many, optional, nullable.
 * @param {JsonSchema} o */
function responseFields(o) {
  const S = o.components.schemas;
  const reached = new Set();
  /** @param {JsonSchema | null | undefined} s */
  const sequence = s => {
    if (!s || typeof s !== 'object') return;
    if (s.$ref) {
      const n = s.$ref.split('/').pop();
      if (reached.has(n)) return;
      reached.add(n);
      sequence(S[n]);
      return;
    }
    for (const v of Object.values(s)) sequence(v);
  };
  for (const ops of Object.values(o.paths)) for (const op of Object.values(ops)) sequence(op.responses?.['200']);
  /** @param {JsonSchema | null | undefined} s @returns {boolean} */
  const nullable = s =>
    !!s && (s.type === 'null' || (Array.isArray(s.type) && s.type.includes('null')) || (s.anyOf ?? []).some(nullable));
  const file = filePerSchema();
  /** @type {Record<string, { fields: number, free: number, nullable: number }>} */
  const per = {};
  for (const n of reached) {
    const d = file.get(n) ?? '?';
    per[d] ??= { fields: 0, free: 0, nullable: 0 };
    const row = per[d];
    /** @param {JsonSchema | null | undefined} s */
    const count = s => {
      if (!s || typeof s !== 'object' || s.$ref) return;
      const required = new Set(s.required ?? []);
      for (const [k, v] of Object.entries(s.properties ?? {})) {
        row.fields++;
        if (!required.has(k)) row.free++;
        if (nullable(v)) row.nullable++;
      }
      for (const [k, v] of Object.entries(s)) if (typeof v === 'object') count(k === 'properties' ? null : v);
      for (const v of Object.values(s.properties ?? {})) count(v);
    };
    count(S[n]);
  }
  return per;
}

test('response fields are required where the server always delivers them: optional and nullable ones become fewer', () => {
  // An optional or nullable field becomes nullable in OpenAPI, the UI types and in Kotlin.
  // Per contract file so that it is visible where the contract is still soft; total 1728 → 1449 fields,
  // optional 719 → 329 (41.6 % → 22.7 %), nullable 700 → 484. The money the server now computes
  // for the clients (purchase_total, tile_*, average_price, day_change, the set detail's pnl_amount)
  // is null where unknown.
  /** @type {Record<string, { free: number, nullable: number }>} */
  const LIMIT = {
    // +2 free, +1 nullable: Trash.total, added() for the released app, and its next_cursor, sent only for a keyset page.
    // +1 free: DeleteWithQuantityResponse.trash, sent only when the last purchase took its item to the trash.
    inventory: { free: 13, nullable: 14 },
    // +1 free: Health.release, missing from servers before 1.0.0; the login page and the app read it.
    // +1 free: `leaf_hex` of the app page, missing from servers before it.
    settings: { free: 16, nullable: 10 },
    // +4 nullable: the figure's part rows (MinifigPartRow), z.unknown() before.
    // +3 free, +13 nullable: GET /minifigs/changes repeats the list's Minifig rows inline, counted a second time;
    // +3 each: the next_cursor of both lists and changes_cursor, sent only when asked for; +1 free: the CSV
    // import's import_id (undo), missing from servers before the journal.
    minifigs: { free: 28, nullable: 47 },
    // +6 nullable: the price history's `current` (PriceNow per condition), z.unknown() before.
    // +1 free: PriceHistoryResponse.bricklink_access, sent for a set only (like set_number).
    // +11 free, +29 nullable: FinanceOverviewResponse.pieces (only with `pieces=1`), the finance table's rows.
    // +4 each: next_cursor of the four valuation and P&L lists, sent only for a keyset page.
    // +2 free: price_service of the price history and the overview, added() for the released app.
    // +2 free: older_price_service of both, sent only while the history still holds the other service's prices.
    finances: { free: 80, nullable: 171 },
    // +1 each: `degraded` on PieceChanged and HouseholdJoined, sent only when a part fell back.
    // +4 free, +11 nullable: the parts row (Part) moved here from the parts route, with category_label.
    // +2 free: `source` of a failed set import row (stored results from before lack it) and `code` of an empty
    // parts list (SetPartsResponse), both missing from servers before them.
    // +1 free: AcquisitionReply.trash, sent only when the last purchase took its set to the trash.
    // +1 free: PieceChanged.ignored, sent only when a sent field was not written.
    shared: { free: 44, nullable: 62 },
    // +2 free, +1 nullable: KeyDeposit's `attested` and `refusal`, missing from servers before them.
    device: { free: 2, nullable: 1 },
    // +1 free: `error` of a batch result row, typed now instead of z.unknown().
    // +1 free: VoucherList.balance_lookup_off, missing from servers before it.
    vouchers: { free: 12, nullable: 17 },
    household: { free: 2, nullable: 4 },
    // +1 free, +1 nullable: `url` of the BrickLink links (BrickLinkRef), z.unknown() before.
    // +1 each: CatalogSetsResponse.next_cursor, sent only for a keyset page and null on the last one.
    catalog: { free: 4, nullable: 23 },
    // +1 free: AppToken.request_bound, missing from API-2 servers before it; the app reads their device list.
    // +1 free: RegistrationStatusResponse.languages, missing from servers before fr/it; the app asks for en there.
    // +2 free: PasskeyList.passkey_only(_active), missing from servers before „Nur Passkey“.
    // +2 free: request_key_bound of the password and passkey sign-in, missing from servers before the binding
    // at sign-in; the app reads them from older servers too.
    // +1 free: TokenInfo.request_proof_origin, sent only by a server that knows its own address.
    // +5 free, +3 nullable: request_key_attested and request_key_refusal of both sign-ins and
    // AppToken.request_attested, missing from servers before them.
    account: { free: 62, nullable: 58 },
    // +5 free, +4 nullable: the rejected corrections echo the optional fields of WantedCorrection.
    // +1 each: WantedListResponse.next_cursor, sent only for a keyset page.
    wanted: { free: 38, nullable: 38 },
    // +1 nullable: PdfState.missingImages, typed Int? instead of z.unknown().
    // +2 free, +1 nullable: the CSV import's preview and skipped_rows, sent only for `check`; a preview
    // error without a line number has row null.
    // +1 each: SetsResponse.next_cursor, sent only for a keyset page and null on the last one.
    // +1 each: SetsResponse.changes_cursor (only with `changes=1`), +1 nullable the changes feed's cursor.
    // +1 free: SetItem.missing_parts, sent in the detail only and missing from servers before it.
    // +1 free: `ignored` of a changed quantity, sent only when a sent field was not written.
    // +1 free: PriceAlertsResponse.bricklink_access, sent in the overview only and missing from servers before it.
    sets: { free: 46, nullable: 68 },
    // +1 each: PartsResponse.next_cursor, sent only for a keyset page and null on the last one.
    parts: { free: 10, nullable: 21 },
    // +1 nullable: JobsResponse.db is typed now, its csv_cache.last_sync is null before the first sync.
    // +6 nullable: the admin log's entries and the price job's progress, z.unknown() before.
    // +1 nullable: CacheStatsResponse.last_backup_at, null before the first backup.sh run.
    // +1 nullable: RequestBindingResponse.required_from, null while request signing is off.
    // +1 free: RequestBindingResponse.unattested_families, missing from servers before it.
    // +2 free: Brick Owl's quota and limit, missing from servers before them.
    management: { free: 44, nullable: 60 },
    // The guest's projections: catalog names, years and prices are null where unknown, purchase
    // prices where the owner hides them; free guest_token, sent to the app alone, and the two
    // conditions of a price history, present only with an acquisition in them. +2 free, +6 nullable:
    // the wanted detail carries the same price history. +1 nullable: a catalog instruction's description.
    // +131 nullable: the guest's projections in the owner's shapes (tile, list, detail, finances) carry the
    // owner's nullable fields, and every purchase figure and date is null without the owner's leave.
    // +1 free: the share's currency, sent by GET /share/info alone (the confirmation has no guest frame).
    // +52 free: the owner's fields added to the routes the released app reads (contract `added()`): an
    // app talking to an older server must still read its answers. +1 free: the guest wanted list's `item`,
    // the owner's name for its rows, so the guest page needs no adapter (src/contract/guestRoutes.ts).
    // +6 nullable (15.12.2026): the guest's `current` (GuestPriceNow per condition), z.unknown() before.
    // +1 free: SharesResponse.languages, missing from servers before fr/it; the app invites in en there.
    // +1 each: the guest set detail's pnl_amount, null without the owner's purchase prices.
    // +1 free: Share.unbound_devices, added() for the released app.
    // +11 free, +29 nullable: the guest overview extends the owner's and inherits its optional `pieces`.
    // +1 each: the guest parts row's category_label.
    // +1 free: GuestShare.request_proof_origin, sent only to a bound app session.
    // +3 free: price_service of the guest's history, wanted detail and overview, added() for the released app.
    // +3 free: older_price_service beside them.
    shares: { free: 81, nullable: 223 },
  };
  const per = responseFields(openapi());
  const sum = Object.values(per).reduce((a, row) => a + row.fields, 0);
  assert.ok(sum > 1400, `only ${sum} response fields — does the search still match?`);
  assert.deepEqual(Object.keys(per).sort(), Object.keys(LIMIT).sort(), 'every contract file has its limit');
  const toMuch = [],
    lessThan = [];
  for (const [file, row] of Object.entries(per)) {
    const s = LIMIT[file];
    for (const kind of /** @type {const} */ (['free', 'nullable'])) {
      if (row[kind] > s[kind]) toMuch.push(`${file}: ${row[kind]} ${kind}, erlaubt ${s[kind]}`);
      if (row[kind] < s[kind]) lessThan.push(`${file} ${kind} ${row[kind]}`);
    }
  }
  assert.deepEqual(toMuch, []);
  const free = Object.values(per).reduce((a, row) => a + row.free, 0);
  assert.ok(free / sum < 0.23, `${free} von ${sum} Antwortfeldern freiwillig`);
  if (lessThan.length) console.log(`  ℹ response fields ${lessThan.join(', ')} — tighten the limit`);
});
