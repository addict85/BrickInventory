import { z } from 'zod';
import {
  type Route,
  time,
  legacyConfirmation,
  stepUpProof,
  WITHOUT_BODY,
  query,
  queryField,
  PAGE,
  PAGES_DETAIL,
  added,
} from './base';
import { GenericResponse } from './shared';
import { input } from './input';
import {
  voucherNumber,
  voucherNumberOrMask,
  voucherPin,
  voucherPinOrMask,
  voucherCurrency,
  voucherCurrencyChange,
} from './voucherValues';

/** The contract checks the format; the service only receives checked values (src/contract/voucherValues.ts). */
const VOUCHER_NUMBER = input.rule(voucherNumber, { type: 'string', pattern: '^[0-9 -]{4,40}$' });
const VOUCHER_PIN = input.rule(voucherPin, { type: ['string', 'null'], pattern: '^\\s*([0-9]{3,10})?\\s*$' });
const VOUCHER_CURRENCY = input.rule(voucherCurrency, { type: ['string', 'null'], pattern: '^([A-Za-z]{3})?$' });
const NUMBER_OR_MASK = input.rule(voucherNumberOrMask, {
  type: 'string',
  pattern: '^([0-9 -]{4,40}|…[0-9]{4})$',
});
const PIN_OR_MASK = input.rule(voucherPinOrMask, {
  type: ['string', 'null'],
  pattern: '^(\\s*([0-9]{3,10})?\\s*|•••)$',
});
const CURRENCY_CHANGE = input.rule(voucherCurrencyChange, {
  type: ['string', 'null'],
  pattern: '^([A-Za-z]{3})?$',
});

export const ParsedVoucher = z.looseObject({
  number: z.string().nullable(),
  pin: z.string().nullable(),
  amount: z.number().optional(),
  currency: z.string().nullable(),
});

export const Voucher = z.looseObject({
  id: z.number().int(),
  number: z.string(),
  pin: z.string().nullable(),
  amount: z.number(),
  currency: z.string(),
  has_pdf: z.boolean(),
  created_at: time,
  updated_at: time,
  balance_checked_at: time.nullable(),
});

export const BalanceReply = z.looseObject({
  success: z.boolean(),
  voucher: Voucher.nullable(),
  displayed: z.string().nullable(),
  currency_changed: z.boolean(),
  /** The account's switch removed the card at 0.00 (soft delete, restorable). */
  removed: z.boolean(),
  reason: z.string().nullable().optional(),
  waitSeconds: z.number().int().nullable().optional(),
  error: z.string().nullable().optional(),
  code: z.string().nullable().optional(),
});

export const VoucherBatch = z.looseObject({
  results: z.array(
    z.looseObject({ number: z.string(), action: z.enum(['added', 'updated', 'error']), error: z.string().optional() }),
  ),
  added: z.number().int(),
  updated: z.number().int(),
  errors: z.number().int(),
  total: z.number().int(),
});

export const VoucherReply = z.looseObject({
  success: z.boolean(),
  voucher: Voucher.nullable().optional(),
  multiple: VoucherBatch.nullable().optional(),
  parsed: ParsedVoucher.nullable().optional(),
  error: z.string().nullable().optional(),
  code: z.string().nullable().optional(),
});

export const VoucherList = z.looseObject({
  success: z.boolean(),
  ...PAGES_DETAIL,
  vouchers: z.array(Voucher),
  /** This server does not ask LEGO for balances: offer no query and promise no nightly one. Named by the
   * exception, since the app reads a missing field as false and an older server always asked. */
  ...added({ balance_lookup_off: z.boolean() }),
});

export const VoucherPlaintext = z.looseObject({
  success: z.literal(true),
  id: z.number().int(),
  number: z.string(),
  pin: z.string().nullable(),
});

export const PdfGrant = z.looseObject({
  success: z.literal(true),
  ticket: z.string(),
  valid_seconds: z.number().int(),
});

export const routes = {
  'GET /api/v2/vouchers': { access: 'login', response: VoucherList, query: query(PAGE) },
  'POST /api/v2/vouchers': {
    access: 'login',
    input: z.strictObject({
      number: VOUCHER_NUMBER,
      pin: VOUCHER_PIN.optional(),
      amount: input.money('amount', { nullable: false, oneCode: 'amount_invalid' }),
      currency: VOUCHER_CURRENCY.optional(),
    }),
    response: VoucherReply,
  },
  'PUT /api/v2/vouchers/:id': {
    access: 'login',
    input: z.strictObject({
      number: NUMBER_OR_MASK.optional(),
      pin: PIN_OR_MASK.optional(),
      amount: input.money('amount', { nullable: false, oneCode: 'amount_invalid' }).optional(),
      currency: CURRENCY_CHANGE.optional(),
    }),
    response: VoucherReply,
  },
  'DELETE /api/v2/vouchers/:id': {
    access: 'login',
    response: GenericResponse,
    ...legacyConfirmation(),
    step: 'voucher',
  },
  // Undo of the delete within RESTORE_DAYS; no confirmation: it gives back what was there, it reveals nothing.
  'POST /api/v2/vouchers/:id/restore': { access: 'login', input: WITHOUT_BODY, response: VoucherReply },
  'POST /api/v2/vouchers/pdf': {
    access: 'login',
    form: true,
    response: VoucherReply,
    input: z.strictObject({
      number: VOUCHER_NUMBER.optional(),
      pin: VOUCHER_PIN.optional(),
      amount: input.money('amount', { nullable: false, oneCode: 'amount_invalid' }).optional(),
      currency: VOUCHER_CURRENCY.optional(),
    }),
  },
  'POST /api/v2/vouchers/:id/balance': { access: 'login', input: WITHOUT_BODY, response: BalanceReply },
  'POST /api/v2/vouchers/:id/plaintext': {
    access: 'login',
    response: VoucherPlaintext,
    ...stepUpProof(),
    secret: true,
    step: 'voucher',
  },
  'POST /api/v2/vouchers/:id/pdf-grant': {
    access: 'login',
    response: PdfGrant,
    ...stepUpProof(),
    secret: true,
    step: 'voucher',
  },
  'POST /api/v2/vouchers/export/pdf-grant': {
    access: 'login',
    response: PdfGrant,
    ...stepUpProof(),
    secret: true,
    step: 'voucher',
  },
  'GET /api/v2/vouchers/:id/pdf': {
    access: 'login',
    kind: 'pdf',
    query: query({ ticket: queryField.text(200), download: queryField.toggle }),
  },
  'GET /api/v2/vouchers/export/pdf': { access: 'login', kind: 'pdf', query: query({ ticket: queryField.text(200) }) },
} satisfies Record<string, Route>;
