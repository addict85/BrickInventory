/** Read-only shares (docs/sharing.md): the owner's routes under /shares, the guest's under /share.
 * The guest's are `access: 'guest'`: open at the entrance, their guard checks the guest session. */
import { z } from 'zod';
import { LANGUAGES } from '../infra/errorTexts';
import { CALLERS, time, whole, added, query, queryField, PAGE, WITHOUT_BODY, stepUpProof } from './base';
import type { Route } from './base';
import {
  GuestFinanceOverviewResponse,
  GuestValuationMinifigsResponse,
  GuestValuationPartsResponse,
  GuestValuationSetsResponse,
} from './sharesFinances';
import {
  GuestAcquisitionsResponse,
  GuestComponentResponse,
  GuestFinancesResponse,
  GuestManualMinifigsResponse,
  GuestManualPartsResponse,
  GuestMinifigStatsResponse,
  GuestMinifigsResponse,
  GuestPartCategoriesResponse,
  GuestPartColorsResponse,
  GuestPartsResponse,
  GuestPartsStatsResponse,
  GuestPriceHistoryResponse,
  GuestSetResponse,
  GuestSetsResponse,
  GuestStatsResponse,
  GuestWantedDetailResponse,
  GuestWantedResponse,
} from './sharesGuest';
export {
  GuestAcquisition,
  GuestAcquisitionsResponse,
  GuestCatalogFacts,
  GuestComponent,
  GuestComponentResponse,
  GuestFinancesResponse,
  GuestInstruction,
  GuestManualMinifig,
  GuestManualMinifigsResponse,
  GuestManualPart,
  GuestManualPartsResponse,
  GuestMinifig,
  GuestMinifigStatsResponse,
  GuestMinifigsResponse,
  GuestPart,
  GuestPartCategoriesResponse,
  GuestPartColorsResponse,
  GuestPartsResponse,
  GuestPartsStatsResponse,
  GuestPriceHistoryResponse,
  GuestPriceNow,
  GuestSet,
  GuestSetResponse,
  GuestSetsResponse,
  GuestStatsResponse,
  GuestValuedSet,
  GuestWanted,
  GuestWantedDetailResponse,
  GuestWantedResponse,
} from './sharesGuest';

// The guest's value tables live apart, as the owner's do in finances.ts; their names stay in this area.
export * from './sharesFinances';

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
  ...added({
    /** Of those, app sessions without a device key (older apps): their token works on any device. */
    unbound_devices: whole,
  }),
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
  /** Announces version 3 of the request proof as TokenInfo does; only from GET /share/info, to a bound app session.
   * Missing (older server, no address of its own): version 2. */
  request_proof_origin: z.string().optional(),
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
/** A sealed, short-lived stand-in for the token in the app link (src/shares/handoff.ts). */
export const ShareHandoff = z.looseObject({ success: z.literal(true), handoff: z.string(), expires_in: whole });
export const ShareHandoffRedeemed = z.looseObject({ success: z.literal(true), token: z.string() });
export const GuestShareResponse = z.looseObject({ success: z.literal(true), share: GuestShare });

const GUEST_LIST = query({ search: queryField.text(), ...PAGE });
/** The owner's sorts; by price and by purchase date only where the share shows purchase prices. */
const GUEST_SET_LIST = query({
  search: queryField.text(),
  theme: queryField.text(),
  sort: queryField.text(40),
  ...PAGE,
});
const GUEST_MANUAL_PARTS_LIST = query({ search: queryField.text(), search_also: queryField.text(), ...PAGE });
const GUEST_PARTS_LIST = query({
  search: queryField.text(),
  search_also: queryField.text(),
  color: queryField.text(64),
  category: queryField.text(),
  spare: z.enum(['0', '1', '']),
  order: z.enum(['color', 'name', 'quantity', 'category']),
  exclude_manual: queryField.toggle,
  with_sets: queryField.toggle,
  ...PAGE,
});
const GUEST_MINIFIG_LIST = query({ search: queryField.text(), source: z.enum(['set', 'manual', '']), ...PAGE });
const GUEST_WANTED_LIST = query({
  search: queryField.text(),
  condition: z.enum(['N', 'U', '']),
  sort: queryField.text(40),
  ...PAGE,
});
const GUEST_VALUATION_LIST = query({
  search: queryField.text(),
  sort: z.enum(['name', 'value', 'pnl', 'purchase']),
  ...PAGE,
});

export const routes = {
  'GET /api/v2/shares': { access: 'login', small: true, response: SharesResponse },
  'POST /api/v2/shares': { access: 'login', ...NEW_SHARE, response: ShareResponse },
  'POST /api/v2/shares/:id/extend': {
    access: 'login',
    ...stepUpProof({ valid_days: z.number().int().min(1).max(365).optional() }),
    response: ShareResponse,
  },
  'POST /api/v2/shares/:id/revoke': { access: 'login', input: WITHOUT_BODY, response: ShareResponse },
  'POST /api/v2/shares/:id/resend': { access: 'login', input: WITHOUT_BODY, response: ShareResponse },

  'POST /api/v2/share/open': {
    access: 'public',
    input: z.strictObject({ token: TOKEN, client: GuestClient.optional() }),
    response: ShareCodeSent,
  },
  'POST /api/v2/share/handoff': {
    access: 'public',
    clients: CALLERS.shareHandoffPage,
    input: z.strictObject({ token: TOKEN }),
    response: ShareHandoff,
    secret: true,
  },
  'POST /api/v2/share/handoff/redeem': {
    access: 'public',
    clients: CALLERS.shareHandoffApp,
    input: z.strictObject({ handoff: z.string().max(400) }),
    response: ShareHandoffRedeemed,
    secret: true,
  },
  'POST /api/v2/share/confirm': {
    access: 'public',
    input: z.strictObject({
      token: TOKEN,
      code: z.string().max(16),
      client: GuestClient.optional(),
      /** Only with `client: "app"`: the device's public key (EC P-256, SPKI DER, Base64). Every later request of
       * the session then carries `X-Request-Proof` signed with it, as a bound app token does. */
      request_key: z.string().max(200).optional(),
    }),
    response: ShareConfirmed,
    secret: true,
  },
  'POST /api/v2/share/logout': {
    access: 'public',
    input: WITHOUT_BODY,
    response: z.looseObject({ success: z.literal(true) }),
  },
  'GET /api/v2/share/info': { access: 'guest', small: true, response: GuestShareResponse },
  'GET /api/v2/share/sets': { access: 'guest', response: GuestSetsResponse, query: GUEST_SET_LIST },
  'GET /api/v2/share/stats': { access: 'guest', small: true, response: GuestStatsResponse },
  'GET /api/v2/share/sets/:setNumber': { access: 'guest', small: true, response: GuestSetResponse },
  'GET /api/v2/share/sets/:setNumber/acquisitions': {
    access: 'guest',
    small: true,
    response: GuestAcquisitionsResponse,
  },
  'GET /api/v2/share/sets/:setNumber/price-history': {
    access: 'guest',
    small: true,
    response: GuestPriceHistoryResponse,
  },
  // A guest set's instructions name these in `local_path` (src/shares/views/views.ts); clients open it as given.
  'GET /api/v2/share/sets/:setNumber/instructions/:id': { access: 'guest', kind: 'pdf', linked: true },
  'GET /api/v2/share/sets/:setNumber/uploads/:id': { access: 'guest', kind: 'pdf', linked: true },
  'GET /api/v2/share/parts': { access: 'guest', response: GuestPartsResponse, query: GUEST_PARTS_LIST },
  'GET /api/v2/share/parts/stats': { access: 'guest', small: true, response: GuestPartsStatsResponse },
  'GET /api/v2/share/parts/colors': { access: 'guest', small: true, response: GuestPartColorsResponse },
  'GET /api/v2/share/parts/categories': { access: 'guest', small: true, response: GuestPartCategoriesResponse },
  'GET /api/v2/share/parts/manual': {
    access: 'guest',
    response: GuestManualPartsResponse,
    query: GUEST_MANUAL_PARTS_LIST,
  },
  'GET /api/v2/share/parts/:partNumber/:colorId': { access: 'guest', small: true, response: GuestComponentResponse },
  'GET /api/v2/share/minifigs': { access: 'guest', response: GuestMinifigsResponse, query: GUEST_MINIFIG_LIST },
  'GET /api/v2/share/minifigs/stats': { access: 'guest', small: true, response: GuestMinifigStatsResponse },
  'GET /api/v2/share/minifigs/manual': { access: 'guest', response: GuestManualMinifigsResponse, query: GUEST_LIST },
  'GET /api/v2/share/minifigs/:figNumber': { access: 'guest', small: true, response: GuestComponentResponse },
  'GET /api/v2/share/wanted': { access: 'guest', response: GuestWantedResponse, query: GUEST_WANTED_LIST },
  'GET /api/v2/share/wanted/:setNumber': { access: 'guest', small: true, response: GuestWantedDetailResponse },
  'GET /api/v2/share/finances': {
    access: 'guest',
    response: GuestFinancesResponse,
    query: query({ ...PAGE }),
    deprecated:
      'Use GET /api/v2/share/finances/{sets,parts,minifigs,overview}, the views both guest clients read; ' +
      'no released client calls it. Dropped with API version 3.',
  },
  'GET /api/v2/share/finances/sets': {
    access: 'guest',
    response: GuestValuationSetsResponse,
    query: GUEST_VALUATION_LIST,
  },
  'GET /api/v2/share/finances/parts': {
    access: 'guest',
    response: GuestValuationPartsResponse,
    query: GUEST_VALUATION_LIST,
  },
  'GET /api/v2/share/finances/minifigs': {
    access: 'guest',
    response: GuestValuationMinifigsResponse,
    query: GUEST_VALUATION_LIST,
  },
  'GET /api/v2/share/finances/overview': {
    access: 'guest',
    small: true,
    response: GuestFinanceOverviewResponse,
    query: query({ period: queryField.text(20) }),
  },
} satisfies Record<string, Route>;
