/** Read-only shares (docs/sharing.md): the owner's routes under /shares, the guest's under /share.
 * The guest's are open at the entrance (PUBLIC_ROUTES) and check the guest session themselves. */
import { z } from 'zod';
import { LANGUAGES } from '../infra/errorTexts';
import { time, whole, wholes, added, query, Q, PAGE, PAGES_DETAIL, WITHOUT_BODY, stepUpProof } from './base';
import type { Route } from './base';
import {
  FinanceOverviewResponse,
  OverviewCards,
  OverviewExcluded,
  OverviewSection,
  OverviewChart,
  PriceChartData,
  PriceHistoryPoint,
} from './finances';
import { Instruction } from './sets';
import { TILE_VALUES } from './shared';

export const ShareView = z.enum(['sets', 'parts', 'minifigs', 'wanted', 'finances']);
export const ShareStatus = z.enum(['active', 'expired', 'revoked']);
export const GuestClient = z.enum(['web', 'app']);

export const ShareAccess = z.looseObject({
  occurred_at: time,
  event: z.enum(['code_sent', 'confirmed', 'opened']),
  client: GuestClient,
});

export const Share = z.looseObject({
  id: whole,
  email: z.string(),
  invitee_name: z.string(),
  owner_name: z.string(),
  views: z.array(ShareView),
  show_purchase_prices: z.boolean(),
  language: z.string(),
  created_at: time,
  expires_at: time,
  revoked_at: time.nullable(),
  last_opened_at: time.nullable(),
  status: ShareStatus,
  /** Devices and browsers that confirmed a code and still hold a guest session. */
  devices: whole,
  recent: z.array(ShareAccess),
});

export const SharesResponse = z.looseObject({
  success: z.literal(true),
  /** Without mail delivery no share can be created: the code reaches the guest only by mail. */
  mail_ready: z.boolean(),
  /** The languages an invitation can be written in; an older server sends none and knows de and en. */
  languages: z.array(z.string()).optional(),
  shares: z.array(Share),
});
export const ShareResponse = z.looseObject({ success: z.literal(true), share: Share });

/** Lasting access that outlives a captured session: creating and extending need a fresh proof. */
const NEW_SHARE = stepUpProof({
  email: z.string().max(254),
  invitee_name: z.string().max(80),
  owner_name: z.string().max(80).nullable().optional(),
  views: z.array(ShareView).min(1).max(5),
  show_purchase_prices: z.boolean().optional(),
  valid_days: z.number().int().min(1).max(365).optional(),
  language: z.enum(LANGUAGES).optional(),
});
export const NewShare = NEW_SHARE.input;

/** What a guest learns about the share: the owner's chosen name, never the account. */
export const GuestShare = z.looseObject({
  owner_name: z.string(),
  views: z.array(ShareView),
  show_purchase_prices: z.boolean(),
  expires_at: time,
  /** The owner's currency, which the views' amounts are in; only from GET /share/info. */
  currency: z.string().optional(),
});

const TOKEN = z.string().max(64);

export const ShareCodeSent = z.looseObject({ success: z.literal(true), sent: z.literal(true) });
export const ShareConfirmed = z.looseObject({
  success: z.literal(true),
  share: GuestShare,
  /** Only for `client: "app"`: the guest credential, sent as `Authorization: Share <guest_token>`.
   * The web gets an httpOnly cookie instead and never sees the value. */
  guest_token: z.string().optional(),
});
export const GuestShareResponse = z.looseObject({ success: z.literal(true), share: GuestShare });

const GuestImage = z.string().nullable();
export const GuestSet = z.looseObject({
  set_number: z.string(),
  name: z.string().nullable(),
  year: whole.nullable(),
  theme: z.string().nullable(),
  pieces: whole.nullable(),
  minifigs: whole.nullable(),
  quantity: whole,
  condition: z.string().nullable(),
  conditions: z.array(z.string()),
  /** Only a market price: where none is known the tile's amount would be the purchase price. */
  market_price: z.number().nullable(),
  /** Null unless the owner shows purchase prices. */
  purchase_price: z.number().nullable(),
  pnl_percent: z.number().nullable(),
  image: GuestImage,
  ...added({
    /** The owner's tile fields (SetItem), so the web page draws the guest's set with the owner's code. */
    image_url: z.string().nullable(),
    image_local: z.string().nullable(),
    added_at: time.nullable(),
    acq_count: whole,
    used_count: whole,
    /** Purchase figures and dates are null unless the owner shows purchase prices. */
    last_purchase: time.nullable(),
    avg_purchase_price: z.number().nullable(),
    max_purchase_price: z.number().nullable(),
    purchase_total: z.number().nullable(),
    purchase_price_estimated: z.boolean().nullable(),
    /** The owner's shape; a file names its guest route in `local_path`. */
    instructions: z.array(Instruction),
    ...TILE_VALUES,
  }),
});
/** An instruction of the set as the owner's detail lists it: the catalog's, then his own (`manual`). */
export const GuestInstruction = z.looseObject({
  /** Counted apart for catalog and own instructions; only with `manual` does it name one. */
  id: whole,
  description: z.string().nullable(),
  /** Where the instruction came from; opened outside the app when there is no file. */
  url: z.string(),
  /** The file lies on the server: GET /api/v2/share/sets/:setNumber/instructions/:id delivers it, for
   * `manual` GET /api/v2/share/sets/:setNumber/uploads/:id. */
  has_file: z.boolean(),
  /** The owner's own instruction (an upload or a remembered link), not the catalog's. */
  manual: z.boolean(),
});
/** One set opened by the guest: the tile's fields and its instructions, no storage, note or account. */
export const GuestSetResponse = z.looseObject({
  success: z.literal(true),
  currency: z.string(),
  set: GuestSet,
  instructions: z.array(GuestInstruction),
  /** Market minus average purchase price, as the owner's price route gives it; null without purchase prices. */
  ...added({ pnl_amount: z.number().nullable() }),
});

const GuestMarket = z.looseObject({
  market_price: z.number().nullable(),
  /** Null unless the owner shows purchase prices. */
  purchase_price: z.number().nullable(),
  pnl_percent: z.number().nullable(),
});
/** The market price of one condition, as the guest sees it. */
export const GuestPriceNow = z.looseObject({ avg_price: z.number().nullable(), qty_avg_price: z.number().nullable() });
/** The set's price history in the owner's currency; the purchase point only with purchase prices. */
export const GuestPriceHistoryResponse = z.looseObject({
  success: z.literal(true),
  /** The newest market price per condition, as the owner's history sends it. */
  ...added({
    set_number: z.string(),
    current: z.looseObject({ N: GuestPriceNow.nullable(), U: GuestPriceNow.nullable() }),
  }),
  currency: z.string(),
  history_new: z.array(PriceHistoryPoint),
  history_used: z.array(PriceHistoryPoint),
  by_condition: z.looseObject({ N: GuestMarket.optional(), U: GuestMarket.optional() }),
  chart: PriceChartData,
});

/** A part or figure opened by the guest, and the owner's sets that contain it (no storage). */
export const GuestComponent = z.looseObject({
  number: z.string(),
  name: z.string().nullable(),
  color_id: whole.nullable(),
  color_name: z.string().nullable(),
  color_hex: z.string().nullable(),
  category_name: z.string().nullable(),
  quantity: whole,
  image: GuestImage,
  ...added({
    total_quantity: whole,
    is_spare: z.boolean(),
    image_url: z.string().nullable(),
    image_local: z.string().nullable(),
  }),
});
export const GuestComponentResponse = z.looseObject({
  success: z.literal(true),
  item: GuestComponent,
  sets: z.array(
    z.looseObject({
      set_number: z.string(),
      name: z.string().nullable(),
      quantity: whole,
      image: GuestImage,
      ...added({
        set_name: z.string().nullable(),
        image_url: z.string().nullable(),
        image_local: z.string().nullable(),
      }),
    }),
  ),
});

export const GuestPart = z.looseObject({
  part_number: z.string(),
  part_name: z.string().nullable(),
  color_id: whole,
  color_name: z.string().nullable(),
  color_hex: z.string().nullable(),
  quantity: whole,
  image: GuestImage,
  ...added({
    bl_part_number: z.string().nullable(),
    total_quantity: whole,
    is_spare: z.boolean(),
    condition: z.string().nullable(),
    category_name: z.string().nullable(),
    image_url: z.string().nullable(),
    image_local: z.string().nullable(),
    /** Only with `with_sets`: the sets the part comes from. */
    in_sets: z.string().nullable(),
  }),
});
export const GuestMinifig = z.looseObject({
  fig_number: z.string(),
  fig_name: z.string().nullable(),
  quantity: whole,
  condition: z.string().nullable(),
  image: GuestImage,
  ...added({
    total_quantity: whole.nullable(),
    conditions: z.array(z.string()),
    source: z.string(),
    set_number: z.string().nullable(),
    in_sets: z.string().nullable(),
    set_added_at: time.nullable(),
    image_url: z.string().nullable(),
    image_local: z.string().nullable(),
  }),
});
/** A manually recorded part or figure as the owner's manual list shows it, without storage, account,
 * note or version; purchase figures and dates only where the owner shows purchase prices. */
const GUEST_PIECE = {
  quantity: whole,
  condition: z.string().nullable(),
  conditions: z.array(z.string()),
  image_url: z.string().nullable(),
  image_local: z.string().nullable(),
  avg_price: z.number().nullable(),
  acq_count: whole.nullable(),
  used_count: whole.nullable(),
  purchase_price: z.number().nullable(),
  unit_price: z.number().nullable(),
  avg_purchase_price: z.number().nullable(),
};
export const GuestManualPart = z.looseObject({
  ...GUEST_PIECE,
  part_number: z.string(),
  bl_part_number: z.string().nullable(),
  part_name: z.string().nullable(),
  color_id: whole,
  color_name: z.string().nullable(),
  color_hex: z.string().nullable(),
  category_name: z.string().nullable(),
  created_at: time.nullable(),
});
export const GuestManualMinifig = z.looseObject({
  ...GUEST_PIECE,
  fig_number: z.string(),
  bl_fig_number: z.string().nullable(),
  fig_name: z.string().nullable(),
});
export const GuestWanted = z.looseObject({
  set_number: z.string(),
  name: z.string().nullable(),
  year: whole.nullable(),
  pieces: whole.nullable(),
  condition: z.string(),
  market_price: z.number().nullable(),
  image: GuestImage,
  ...added({
    num_parts: whole.nullable(),
    theme_id: whole.nullable(),
    created_at: time.nullable(),
    currency: z.string(),
    image_url: z.string().nullable(),
    image_local: z.string().nullable(),
    /** Whether the owner holds the set; always false unless the share shows his sets. */
    owned: z.boolean(),
    price_comparison_url: z.string().nullable(),
  }),
});
export const GuestValuedSet = z.looseObject({
  set_number: z.string(),
  name: z.string().nullable(),
  year: whole.nullable(),
  quantity: whole,
  condition: z.string(),
  market_price: z.number().nullable(),
  value_total: z.number().nullable(),
  /** Null unless the owner shows purchase prices. */
  purchase_price: z.number().nullable(),
  purchase_total: z.number().nullable(),
  image: GuestImage,
});

export const GuestSetsResponse = z.looseObject({
  success: z.literal(true),
  total: whole,
  ...added({ count: whole }),
  currency: z.string(),
  /** The owner's themes for the filter; filled on the first page. */
  themes: z.array(z.string()),
  sets: z.array(GuestSet),
});
export const GuestPartsResponse = z.looseObject({
  success: z.literal(true),
  total: whole,
  page: whole,
  page_size: whole,
  parts: z.array(GuestPart),
});
export const GuestMinifigsResponse = z.looseObject({
  success: z.literal(true),
  total: whole,
  figs: z.array(GuestMinifig),
});
export const GuestWantedResponse = z.looseObject({
  success: z.literal(true),
  ...PAGES_DETAIL,
  currency: z.string(),
  items: z.array(GuestWanted),
  ...added({ item: z.array(GuestWanted) }), // the owner's name for the rows; `items` for apps until API 3
});
/** What the catalog says about a wanted set, read from the server's own tables (no BrickLink call). */
export const GuestCatalogFacts = z.looseObject({
  theme_name: z.string().nullable(),
  num_parts: whole.nullable(),
  minifigs: whole.nullable(),
  bricklink_url: z.string().nullable(),
  price_comparison_url: z.string().nullable(),
});
/** One set of the wanted list: its entries per wanted condition and the price history of a held set. */
export const GuestWantedDetailResponse = GuestPriceHistoryResponse.extend({
  items: z.array(GuestWanted),
  ...added({ catalog: GuestCatalogFacts.nullable() }),
});
export const GuestFinancesResponse = z.looseObject({
  success: z.literal(true),
  currency: z.string(),
  as_of: time,
  market_value: z.number(),
  cost_basis: z.number().nullable(),
  pnl_amount: z.number().nullable(),
  pnl_percent: z.number().nullable(),
  history: z.array(z.looseObject({ date: z.string(), value: z.number() })),
  /** The app's value curve; its purchase line only with purchase prices. */
  chart: OverviewChart,
  ...PAGES_DETAIL,
  sets: z.array(GuestValuedSet),
});

/** A purchase of a shown set: only day, condition, quantity and price, never note, account or storage. */
export const GuestAcquisition = z.looseObject({
  created_at: z.string().nullable(),
  condition: z.string(),
  quantity: whole,
  purchase_price: z.number().nullable(),
  currency: z.string().nullable(),
  price_estimated: z.boolean(),
});
export const GuestAcquisitionsResponse = z.looseObject({
  success: z.literal(true),
  acquisitions: z.array(GuestAcquisition),
});

/** The collection's counters, over the shared views only (0 for a view the share leaves out). */
export const GuestStatsResponse = z.looseObject({
  success: z.literal(true),
  stats: z.looseObject({
    currency: z.string(),
    ...wholes('total_sets', 'total_quantity', 'total_pieces', 'total_instructions', 'total_parts'),
    ...wholes('set_parts', 'manual_parts', 'total_minifigs'),
  }),
});
export const GuestPartsStatsResponse = z.looseObject({
  success: z.literal(true),
  stats: z.looseObject(wholes('unique_parts', 'unique_colors', 'total_parts', 'manual_parts')),
});
export const GuestMinifigStatsResponse = z.looseObject({
  success: z.literal(true),
  stats: z.looseObject(wholes('types', 'total_quantity', 'manual')),
});
const COUNTS = wholes('unique_parts', 'total_quantity');
const NAME = z.string().nullable();
export const GuestPartColorsResponse = z.looseObject({
  success: z.literal(true),
  colors: z.array(z.looseObject({ color_name: NAME, color_hex: NAME, ...COUNTS })),
});
export const GuestPartCategoriesResponse = z.looseObject({
  success: z.literal(true),
  categories: z.array(z.looseObject({ category_name: NAME, label: NAME, ...COUNTS })),
});
export const GuestManualPartsResponse = z.looseObject({
  success: z.literal(true),
  ...PAGES_DETAIL,
  parts: z.array(GuestManualPart),
});
export const GuestManualMinifigsResponse = z.looseObject({
  success: z.literal(true),
  ...PAGES_DETAIL,
  figs: z.array(GuestManualMinifig),
});

/** A purchase row of the finances; only sent where the owner shows purchase prices. */
export const GuestValuationAcquisition = z.looseObject({
  condition: z.string(),
  quantity: whole,
  created_at: time.nullable(),
  purchase_price: z.number().nullable(),
  purchase_total: z.number().nullable(),
  avg_price: z.number().nullable(),
  value_total: z.number().nullable(),
  pnl_percent: z.number().nullable(),
  price_estimated: z.boolean(),
});
/** What every valued row of the finances carries: market figures always, purchase figures only with
 * purchase prices (else null, and no purchase rows). */
const GUEST_VALUED = {
  quantity: whole,
  condition: z.string().nullable(),
  conditions: z.array(z.string()),
  image_url: z.string().nullable(),
  image_local: z.string().nullable(),
  avg_price: z.number().nullable(),
  value_total: z.number().nullable(),
  purchase_price: z.number().nullable(),
  purchase_total: z.number().nullable(),
  pnl_percent: z.number().nullable(),
  acquisitions: z.array(GuestValuationAcquisition),
};
export const GuestValuationSet = z.looseObject({
  ...GUEST_VALUED,
  set_number: z.string(),
  name: z.string().nullable(),
  year: whole.nullable(),
  added_at: time.nullable(),
  min_price: z.number().nullable(),
  max_price: z.number().nullable(),
  qty_avg_price: z.number().nullable(),
  no_price: z.boolean(),
  bl_unknown: z.boolean(),
  price_pending: z.boolean(),
  error: z.string().nullable(),
  error_code: z.string().nullable(),
});
export const GuestValuationPart = z.looseObject({
  ...GUEST_VALUED,
  part_number: z.string(),
  bl_part_number: z.string().nullable(),
  part_name: z.string().nullable(),
  color_id: whole,
  color_name: z.string().nullable(),
  color_hex: z.string().nullable(),
});
export const GuestValuationMinifig = z.looseObject({
  ...GUEST_VALUED,
  fig_number: z.string(),
  bl_fig_number: z.string().nullable(),
  fig_name: z.string().nullable(),
  estimated_from_parts: z.boolean().nullable(),
  coverage: z.number().nullable(),
});
const GUEST_VALUATION = { success: z.literal(true), ...PAGES_DETAIL, currency: z.string(), value_total: z.number() };
export const GuestValuationSetsResponse = z.looseObject({ ...GUEST_VALUATION, sets: z.array(GuestValuationSet) });
export const GuestValuationPartsResponse = z.looseObject({ ...GUEST_VALUATION, parts: z.array(GuestValuationPart) });
export const GuestValuationMinifigsResponse = z.looseObject({
  ...GUEST_VALUATION,
  figs: z.array(GuestValuationMinifig),
});
/** The owner's overview; what the purchase prices make (cost basis, gain, sums paid, the purchase line)
 * is null unless the owner shows them. */
export const GuestFinanceOverviewResponse = FinanceOverviewResponse.extend({
  success: z.literal(true),
  cards: OverviewCards.extend({ total_paid: z.number().nullable() }),
  excluded: OverviewExcluded.extend({ without_market_price_cost: z.number().nullable() }),
  sections: z.looseObject({
    sets: OverviewSection.extend({ purchase: z.number().nullable() }),
    parts: OverviewSection.extend({ purchase: z.number().nullable() }),
    figs: OverviewSection.extend({ purchase: z.number().nullable() }),
  }),
});

const GUEST_LIST = query({ search: Q.text(), ...PAGE });
/** The owner's sorts; by price and by purchase date only where the share shows purchase prices. */
const GUEST_SET_LIST = query({ search: Q.text(), theme: Q.text(), sort: Q.text(40), ...PAGE });
const GUEST_PARTS_LIST = query({
  search: Q.text(),
  color: Q.text(64),
  category: Q.text(),
  spare: z.enum(['0', '1', '']),
  order: z.enum(['color', 'name', 'quantity']),
  exclude_manual: Q.toggle,
  with_sets: Q.toggle,
  ...PAGE,
});
const GUEST_MINIFIG_LIST = query({ search: Q.text(), source: z.enum(['set', 'manual', '']), ...PAGE });
const GUEST_WANTED_LIST = query({ search: Q.text(), condition: z.enum(['N', 'U', '']), sort: Q.text(40), ...PAGE });
const GUEST_VALUATION_LIST = query({ search: Q.text(), sort: z.enum(['name', 'value', 'pnl', 'purchase']), ...PAGE });

export const routes = {
  'GET /api/v2/shares': { small: true, response: SharesResponse },
  'POST /api/v2/shares': { ...NEW_SHARE, response: ShareResponse },
  'POST /api/v2/shares/:id/extend': {
    ...stepUpProof({ valid_days: z.number().int().min(1).max(365).optional() }),
    response: ShareResponse,
  },
  'POST /api/v2/shares/:id/revoke': { input: WITHOUT_BODY, response: ShareResponse },
  'POST /api/v2/shares/:id/resend': { input: WITHOUT_BODY, response: ShareResponse },

  'POST /api/v2/share/open': {
    input: z.strictObject({ token: TOKEN, client: GuestClient.optional() }),
    response: ShareCodeSent,
  },
  'POST /api/v2/share/confirm': {
    input: z.strictObject({ token: TOKEN, code: z.string().max(16), client: GuestClient.optional() }),
    response: ShareConfirmed,
    secret: true,
  },
  'POST /api/v2/share/logout': { input: WITHOUT_BODY, response: z.looseObject({ success: z.literal(true) }) },
  'GET /api/v2/share/info': { small: true, response: GuestShareResponse },
  'GET /api/v2/share/sets': { response: GuestSetsResponse, query: GUEST_SET_LIST },
  'GET /api/v2/share/stats': { small: true, response: GuestStatsResponse },
  'GET /api/v2/share/sets/:setNumber': { small: true, response: GuestSetResponse },
  'GET /api/v2/share/sets/:setNumber/acquisitions': { small: true, response: GuestAcquisitionsResponse },
  'GET /api/v2/share/sets/:setNumber/price-history': { small: true, response: GuestPriceHistoryResponse },
  // A guest set's instructions name these in `local_path` (src/shares/views.ts); clients open it as given.
  'GET /api/v2/share/sets/:setNumber/instructions/:id': { kind: 'pdf', linked: true },
  'GET /api/v2/share/sets/:setNumber/uploads/:id': { kind: 'pdf', linked: true },
  'GET /api/v2/share/parts': { response: GuestPartsResponse, query: GUEST_PARTS_LIST },
  'GET /api/v2/share/parts/stats': { small: true, response: GuestPartsStatsResponse },
  'GET /api/v2/share/parts/colors': { small: true, response: GuestPartColorsResponse },
  'GET /api/v2/share/parts/categories': { small: true, response: GuestPartCategoriesResponse },
  'GET /api/v2/share/parts/manual': { response: GuestManualPartsResponse, query: GUEST_LIST },
  'GET /api/v2/share/parts/:partNumber/:colorId': { small: true, response: GuestComponentResponse },
  'GET /api/v2/share/minifigs': { response: GuestMinifigsResponse, query: GUEST_MINIFIG_LIST },
  'GET /api/v2/share/minifigs/stats': { small: true, response: GuestMinifigStatsResponse },
  'GET /api/v2/share/minifigs/manual': { response: GuestManualMinifigsResponse, query: GUEST_LIST },
  'GET /api/v2/share/minifigs/:figNumber': { small: true, response: GuestComponentResponse },
  'GET /api/v2/share/wanted': { response: GuestWantedResponse, query: GUEST_WANTED_LIST },
  'GET /api/v2/share/wanted/:setNumber': { small: true, response: GuestWantedDetailResponse },
  'GET /api/v2/share/finances': {
    response: GuestFinancesResponse,
    query: query({ ...PAGE }),
    deprecated:
      'Use GET /api/v2/share/finances/{sets,parts,minifigs,overview}, the views both guest clients read; ' +
      'no released client calls it. Dropped with API version 3.',
  },
  'GET /api/v2/share/finances/sets': { response: GuestValuationSetsResponse, query: GUEST_VALUATION_LIST },
  'GET /api/v2/share/finances/parts': { response: GuestValuationPartsResponse, query: GUEST_VALUATION_LIST },
  'GET /api/v2/share/finances/minifigs': { response: GuestValuationMinifigsResponse, query: GUEST_VALUATION_LIST },
  'GET /api/v2/share/finances/overview': {
    small: true,
    response: GuestFinanceOverviewResponse,
    query: query({ period: Q.text(20) }),
  },
} satisfies Record<string, Route>;
