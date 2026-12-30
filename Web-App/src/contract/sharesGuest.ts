// The schemas of what a share's guest reads: sets, parts, figures, wanted list and their counts.
import { z } from 'zod';
import { time, whole, wholes, added, PAGES_DETAIL } from './base';
import { OverviewChart, PriceChartData, PriceHistoryPoint } from './finances';
import { Instruction } from './sets';
import { TILE_VALUES } from './shared';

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
  /** As in the owner's history: the guest reads whose prices these are. */
  ...added({ price_service: z.enum(['bricklink', 'brickowl']) }),
  /** The other service, while prices recorded before a switch are still in the history; named the same way. */
  older_price_service: z.enum(['bricklink', 'brickowl']).optional(),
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
  /** Only with `order=category`: the category's name the list is sorted by. */
  category_label: z.string().nullable().optional(),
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
