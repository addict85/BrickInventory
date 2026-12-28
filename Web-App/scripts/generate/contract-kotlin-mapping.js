'use strict';

/**
 * What the contract does not say but the app's Kotlin types need: names
 * for shapes without a telling name, domain types instead of text, the bodies of the
 * requests. Read by contract-kotlin-dtos.js.
 */

const { NAMES, FIELD_TYPES } = require('./contract-kotlin-names');

/** Domain types from core-model: package, empty value, optionally an own serializer (then always nullable). */
/** @type {Record<string, { pkg: string, empty: string, serializer?: string }>} */
const DOMAIN_TYPES = {
  Condition: {
    pkg: 'ch.brickinventoryapp.model.domain.Condition',
    empty: 'Condition.NEW',
  },
  CurrencyCode: {
    pkg: 'ch.brickinventoryapp.model.domain.CurrencyCode',
    empty: 'CurrencyCode.NONE',
  },
  RunStatus: {
    pkg: 'ch.brickinventoryapp.model.domain.RunStatus',
    empty: 'RunStatus.UNKNOWN',
  },
  AlertDirection: {
    pkg: 'ch.brickinventoryapp.model.domain.AlertDirection',
    empty: 'AlertDirection.BELOW',
  },
  Design: {
    pkg: 'ch.brickinventoryapp.model.appearance.Design',
    empty: 'null',
    serializer: 'ch.brickinventoryapp.model.appearance.DesignOrNothing',
  },
};

/** `<Class>.<json>` → Kotlin expression as the default of an optional field instead of the empty value. */
/** @type {Record<string, string>} */
const DEFAULTS = {
  'LoginRequest.label': '"Android App"',
  'LoginRequest.never_expires': 'false',
  'LoginRequest.scope': 'TOKEN_SCOPE_APP',
  'QrLoginRequest.label': '"Android App"',
  'QrCollectRequest.preview': 'false',
  'EndOthersRequest.accesses': 'true',
  'RegisterRequest.language': '"de"',
  'VoucherRequest.currency': 'CurrencyCode.CHF',
  'PdfJobRequest.sets': 'emptyList()',
  'PdfJobRequest.parts': 'emptyList()',
  'PdfJobPart.is_fig': 'false',
  'AddSetRequest.quantity': '1',
  'PriceAlertRequest.condition': 'Condition.NEW',
  'WantedItemRequest.condition': 'Condition.NEW',
  'WantedItemTakeoverRequest.quantity': '1',
  'AddPartRequest.color_id': 'NO_COLOR',
  'AddPartRequest.quantity': '1',
  'AddMinifigRequest.quantity': '1',
  'PasskeyLoginRequest.label': '"Android App"',
  'PasskeyLoginRequest.never_expires': 'false',
  'PasskeyLoginRequest.scope': 'TOKEN_SCOPE_APP',
  'PasskeyLoginRequest.with_token': 'true',
};

/** `<Class>.<json>` → name of the property, where the JSON name says nothing. */
/** @type {Record<string, string>} */
const PROPERTIES = {
  'ConditionValuation.pnl_percent': 'pnlPct',
  'ConditionValuation.pnl_pct': 'pnlPctText',
  'PriceByCondition.N': 'new',
  'PriceByCondition.U': 'used',
  'CurrentByCondition.N': 'new',
  'CurrentByCondition.U': 'used',
};

/** Constants from core-model that a default may name. */
/** @type {Record<string, string>} */
const CONSTANTS = {
  NO_COLOR: 'ch.brickinventoryapp.model.domain.NO_COLOR',
  TOKEN_SCOPE_APP: 'ch.brickinventoryapp.model.domain.TOKEN_SCOPE_APP',
};

/** Response fields that may be missing and are then null instead of empty. */
const NULLABLE = new Set([
  // Missing is an older server: unknown, not “no access”.
  'PriceAlertsResponse.bricklink_access',
  'QrMessage.pickup',
  'QrMessage.code',
  'QrPickup.username',
  'QrPickup.key_nonce',
  'ProfileSavedResponse.emailChanged',
  'ProfileSavedResponse.emailSent',
  'PnlTotals.positions',
  'PnlTotals.positions_valued',
  'PnlTotals.positions_without_market_price',
  'PnlTotals.positions_without_purchase_price',
  'PnlTotals.baseline_cost',
  'PnlTotals.baseline_market_value',
  'PnlTotals.baseline_pnl_amount',
  'PnlTotals.cost_without_market_price',
  'PnlTotals.market_value_without_purchase_price',
  'DashboardStats.set_parts',
  'DashboardStats.manual_parts',
  'PortfolioHistoryResponse.chart',
  'ParsedVoucher.amount',
  'AcquisitionTotals.amount',
  'PasskeyOptions.options',
  'AddSetResponse.supplement',
  'PartsStats.manual_parts',
]);

/** Body fields the app always sends, never null: the contract leaves them optional for older clients. */
const REQUIRED = new Set([
  'DeviceKeyRequest.chain',
  'WantedItemRequest.condition',
  'PriceAlertRequest.condition',
  'VoucherRequest.currency',
  'PdfJobPart.is_fig',
  'LoginRequest.label',
  'QrLoginRequest.label',
  'PasskeyLoginRequest.label',
  'LoginRequest.username',
  'LoginRequest.password',
  'QrLoginRequest.token',
  'QrCollectRequest.pickup',
  'QrDiscard.pickup',
  'RegisterRequest.username',
  'RegisterRequest.email',
  'RegisterRequest.password',
  'ForgotPasswordRequest.email',
  'ProfileRequest.username',
  'ProfileRequest.email',
  'PasswordChange.current',
  'PasswordChange.newPassword',
  'StepChallengeRequest.action',
  'StepApprovalRequest.challenge',
  'StepApprovalRequest.signature',
  'VoucherRequest.number',
  'VoucherRequest.amount',
  'MoveSetRequest.to_user_id',
  'PasskeyOptionsRequest.purpose',
  'PdfJobSet.set_number',
  'PdfJobPart.part_number',
  'PdfJobPart.quantity',
  'AddSetRequest.set_number',
  'UpdateManualItemRequest.quantity',
  'PriceAlertRequest.direction',
  'PriceAlertRequest.threshold',
  'WantedItemOwnerRequest.owner_user_id',
  'WantedItemOwnerRequest.new_owner',
  'WantedItemRequest.set_number',
  'AddPartRequest.part_number',
  'AddMinifigRequest.fig_number',
  'HoldingPart.part_number',
  'HoldingPart.color_id',
  'HoldingRequest.parts',
  'PartColorRequest.color_id',
  'StorageRequest.storage',
  'StorageNameRequest.name',
]);

/**
 * Optional body fields that go out as null instead of being dropped: there null means
 * "clear" for the server, omitting means "unchanged".
 */
const NULL_SEND = new Set([
  'EndOthersRequest.password',
  'EndOthersRequest.code',
  'RegisterRequest.first_name',
  'RegisterRequest.last_name',
  'ProfileRequest.first_name',
  'ProfileRequest.last_name',
  'ProfileRequest.password_current',
  'ProfileRequest.code',
  'PasswordChange.code',
  'SecondFactorRequest.password',
  'SecondFactorRequest.code',
  'HouseholdRedeemRequest.password',
  'HouseholdRedeemRequest.factor_code',
  'VoucherRequest.pin',
  'MoveSetRequest.from_user_id',
  'MoveSetRequest.acquisition_ids',
  'UpdateAcquisitionRequest.purchase_price',
  'UpdateAcquisitionRequest.unit_price',
  'UpdateAcquisitionRequest.condition',
  'UpdateAcquisitionRequest.quantity',
  'UpdateAcquisitionRequest.date',
  'UpdateAcquisitionRequest.owner_user_id',
  'PdfJobSet.name',
  'PdfJobPart.bl_part_number',
  'PdfJobPart.part_name',
  'PdfJobPart.color_name',
  'PdfJobPart.color_hex',
  'PdfJobPart.color_id',
  'PdfJobPart.image_local',
  'PdfJobPart.image_url',
  'AddSetRequest.purchase_price',
  'AddSetRequest.condition',
  'AddSetRequest.owner_user_id',
  'AddSetRequest.storage',
  'UpdateManualItemRequest.unit_price',
  'UpdateManualItemRequest.bl_fig_number',
  'UpdateManualItemRequest.condition',
  'WantedItemRequest.owner_user_id',
  'WantedItemTakeoverRequest.purchase_price',
  'WantedItemTakeoverRequest.condition',
  'WantedItemTakeoverRequest.owner_user_id',
  'WantedItemTakeoverRequest.storage',
  'AddPartRequest.color_name',
  'AddPartRequest.color_hex',
  'AddPartRequest.unit_price',
  'AddPartRequest.condition',
  'AddPartRequest.owner_user_id',
  'AddPartRequest.storage',
  'AddMinifigRequest.bl_fig_number',
  'AddMinifigRequest.unit_price',
  'AddMinifigRequest.condition',
  'AddMinifigRequest.owner_user_id',
  'AddMinifigRequest.storage',
  'PartColorRequest.color_name',
  'PartColorRequest.color_hex',
  'StorageDefaultRequest.id',
]);

/** Schemas the app keeps itself: ErrorCode carries an identifier and a fallback for the unknown. */
const OMIT = new Set(['ErrorCode']);

/** `<METHOD> <path>` → name of the body the app sends. */
/** @type {Record<string, string>} */
const REQUESTS = {
  'DELETE /api/v2/settings/tokens/{tokenId}': 'SecondFactorRequest',
  'DELETE /api/v2/vouchers/{id}': 'SecondFactorRequest',
  'POST /api/v2/auth/change-password': 'PasswordChange',
  'POST /api/v2/auth/forgot-password': 'ForgotPasswordRequest',
  'POST /api/v2/auth/login': 'LoginRequest',
  'POST /api/v2/auth/passkey/login': 'PasskeyLoginRequest',
  'POST /api/v2/auth/passkey/login/options': 'PasskeyOptionsRequest',
  'POST /api/v2/auth/qr-login': 'QrLoginRequest',
  'POST /api/v2/auth/qr-login/collect': 'QrCollectRequest',
  'POST /api/v2/auth/qr-login/discard': 'QrDiscard',
  'POST /api/v2/auth/register': 'RegisterRequest',
  'POST /api/v2/auth/server-proof': 'ServerProofRequest',
  'POST /api/v2/auth/second-factor/codes': 'SecondFactorRequest',
  'POST /api/v2/auth/second-factor/confirm': 'SecondFactorRequest',
  'POST /api/v2/auth/second-factor/disable': 'SecondFactorRequest',
  'DELETE /api/v2/auth/account': 'SecondFactorRequest',
  'DELETE /api/v2/trash': 'SecondFactorRequest',
  'DELETE /api/v2/trash/{id}': 'SecondFactorRequest',
  'DELETE /api/v2/inventory': 'SecondFactorRequest',
  'DELETE /api/v2/auth/passkeys/{id}': 'SecondFactorRequest',
  'POST /api/v2/auth/passkey/register/options': 'SecondFactorRequest',
  'POST /api/v2/auth/passkey/register': 'PasskeyRegisterRequest',
  'POST /api/v2/auth/second-factor/setup': 'SecondFactorRequest',
  'POST /api/v2/device/key': 'DeviceKeyRequest',
  'POST /api/v2/device/step/approval': 'StepApprovalRequest',
  'POST /api/v2/device/step/challenge': 'StepChallengeRequest',
  'POST /api/v2/minifigs': 'AddMinifigRequest',
  'POST /api/v2/outbox/batch': 'OutboxBatchRequest',
  'POST /api/v2/parts': 'AddPartRequest',
  'POST /api/v2/parts/owned': 'HoldingRequest',
  'POST /api/v2/sets': 'AddSetRequest',
  'POST /api/v2/sets/partslist-pdf': 'PdfJobRequest',
  'POST /api/v2/sets/{setNumber}/move': 'MoveSetRequest',
  'POST /api/v2/settings/household/redeem': 'HouseholdRedeemRequest',
  'POST /api/v2/shares': 'ShareInviteRequest',
  'POST /api/v2/shares/{id}/extend': 'ShareExtendRequest',
  'POST /api/v2/share/confirm': 'ShareConfirmRequest',
  'POST /api/v2/share/open': 'ShareOpenRequest',
  'POST /api/v2/share/handoff/redeem': 'ShareHandoffRedeemRequest',
  'POST /api/v2/settings/household/redeem/check': 'HouseholdRedeemCheckRequest',
  'POST /api/v2/settings/sessions/end-others': 'EndOthersRequest',
  'POST /api/v2/storage/locations': 'StorageNameRequest',
  'POST /api/v2/vouchers': 'VoucherRequest',
  'POST /api/v2/vouchers/export/pdf-grant': 'SecondFactorRequest',
  'POST /api/v2/vouchers/{id}/pdf-grant': 'SecondFactorRequest',
  'POST /api/v2/vouchers/{id}/plaintext': 'SecondFactorRequest',
  'POST /api/v2/wanted': 'WantedItemRequest',
  'POST /api/v2/wanted/{setNumber}/{condition}/take-over': 'WantedItemTakeoverRequest',
  'PUT /api/v2/auth/profile': 'ProfileRequest',
  'PUT /api/v2/minifigs/{figNumber}': 'UpdateManualItemRequest',
  'PUT /api/v2/minifigs/{figNumber}/acquisitions/{id}': 'UpdateAcquisitionRequest',
  'PUT /api/v2/minifigs/{figNumber}/storage': 'StorageRequest',
  'PUT /api/v2/parts/{partNumber}/{colorId}': 'UpdateManualItemRequest',
  'PUT /api/v2/parts/{partNumber}/{colorId}/acquisitions/{id}': 'UpdateAcquisitionRequest',
  'PUT /api/v2/parts/{partNumber}/{colorId}/color': 'PartColorRequest',
  'PUT /api/v2/parts/{partNumber}/{colorId}/storage': 'StorageRequest',
  'PUT /api/v2/sets/{setNumber}': 'UpdateQuantityRequest',
  'PUT /api/v2/sets/{setNumber}/acquisitions/{id}': 'UpdateAcquisitionRequest',
  'PUT /api/v2/sets/{setNumber}/alert': 'PriceAlertRequest',
  'PUT /api/v2/sets/{setNumber}/missing-parts': 'MissingPartsRequest',
  'PUT /api/v2/sets/{setNumber}/storage': 'StorageRequest',
  'PUT /api/v2/storage/default': 'StorageDefaultRequest',
  'PUT /api/v2/storage/locations/{id}': 'StorageNameRequest',
  'PUT /api/v2/vouchers/{id}': 'VoucherRequest',
  'PUT /api/v2/wanted/{setNumber}/{condition}/owner': 'WantedItemOwnerRequest',
};

module.exports = {
  OMIT,
  DOMAIN_TYPES,
  NAMES,
  FIELD_TYPES,
  DEFAULTS,
  PROPERTIES,
  CONSTANTS,
  NULLABLE,
  REQUIRED,
  NULL_SEND,
  REQUESTS,
};
