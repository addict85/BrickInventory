/** Read-only shares (docs/sharing.md): the owner's routes under /shares, the guest's under /share.
 * The guest's are open at the entrance (PUBLIC_ROUTES) and check the guest session themselves. */
import { z } from 'zod';
import { time, whole, query, Q, PAGE, PAGES_DETAIL, WITHOUT_BODY, type Route } from './base';
import { OverviewChart, PriceChartData, PriceHistoryPoint } from './finances';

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
  shares: z.array(Share),
});
export const ShareResponse = z.looseObject({ success: z.literal(true), share: Share });

export const NewShare = z.strictObject({
  email: z.string().max(254),
  invitee_name: z.string().max(80),
  owner_name: z.string().max(80).nullable().optional(),
  views: z.array(ShareView).min(1).max(5),
  show_purchase_prices: z.boolean().optional(),
  valid_days: z.number().int().min(1).max(365).optional(),
  language: z.enum(['de', 'en']).optional(),
});

/** What a guest learns about the share: the owner's chosen name, never the account. */
export const GuestShare = z.looseObject({
  owner_name: z.string(),
  views: z.array(ShareView),
  show_purchase_prices: z.boolean(),
  expires_at: time,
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
});

const GuestMarket = z.looseObject({
  market_price: z.number().nullable(),
  /** Null unless the owner shows purchase prices. */
  purchase_price: z.number().nullable(),
  pnl_percent: z.number().nullable(),
});
/** The set's price history in the owner's currency; the purchase point only with purchase prices. */
export const GuestPriceHistoryResponse = z.looseObject({
  success: z.literal(true),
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
});
export const GuestComponentResponse = z.looseObject({
  success: z.literal(true),
  item: GuestComponent,
  sets: z.array(
    z.looseObject({ set_number: z.string(), name: z.string().nullable(), quantity: whole, image: GuestImage }),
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
});
export const GuestMinifig = z.looseObject({
  fig_number: z.string(),
  fig_name: z.string().nullable(),
  quantity: whole,
  condition: z.string().nullable(),
  image: GuestImage,
});
export const GuestWanted = z.looseObject({
  set_number: z.string(),
  name: z.string().nullable(),
  year: whole.nullable(),
  pieces: whole.nullable(),
  condition: z.string(),
  market_price: z.number().nullable(),
  image: GuestImage,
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
});
/** One set of the wanted list: its entries per wanted condition and the price history of a held set. */
export const GuestWantedDetailResponse = GuestPriceHistoryResponse.extend({ items: z.array(GuestWanted) });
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

const GUEST_LIST = query({ search: Q.text(), ...PAGE });
const GUEST_SET_LIST = query({ search: Q.text(), theme: Q.text(), sort: Q.text(40), ...PAGE });

export const routes = {
  'GET /api/v2/shares': { small: true, response: SharesResponse },
  'POST /api/v2/shares': { input: NewShare, response: ShareResponse },
  'POST /api/v2/shares/:id/extend': {
    input: z.strictObject({ valid_days: z.number().int().min(1).max(365).optional() }),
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
  'GET /api/v2/share/sets/:setNumber': { small: true, response: GuestSetResponse },
  'GET /api/v2/share/sets/:setNumber/price-history': { small: true, response: GuestPriceHistoryResponse },
  'GET /api/v2/share/sets/:setNumber/instructions/:id': { kind: 'pdf' },
  'GET /api/v2/share/sets/:setNumber/uploads/:id': { kind: 'pdf' },
  'GET /api/v2/share/parts': { response: GuestPartsResponse, query: GUEST_LIST },
  'GET /api/v2/share/parts/:partNumber/:colorId': { small: true, response: GuestComponentResponse },
  'GET /api/v2/share/minifigs': { response: GuestMinifigsResponse, query: GUEST_LIST },
  'GET /api/v2/share/minifigs/:figNumber': { small: true, response: GuestComponentResponse },
  'GET /api/v2/share/wanted': { response: GuestWantedResponse, query: GUEST_LIST },
  'GET /api/v2/share/wanted/:setNumber': { small: true, response: GuestWantedDetailResponse },
  'GET /api/v2/share/finances': { response: GuestFinancesResponse, query: query({ ...PAGE }) },
} satisfies Record<string, Route>;
