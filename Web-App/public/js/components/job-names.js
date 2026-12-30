// Names of the job kinds and statuses in the UI language.

import { tText } from '../../i18n.js';

/**
 * Names of the job kinds and statuses — spelled out, so that every key stands checkably in the dictionary.
 * @type {Record<string, () => string>}
 */
const KIND_NAMES = {
  rework: () => tText('monitor.kind.rework'),
  images: () => tText('monitor.kind.images'),
  pdf: () => tText('monitor.kind.pdf'),
  csv_import: () => tText('monitor.kind.csv_import'),
  exchange_rates: () => tText('monitor.kind.wechselkurse'),
  instructions: () => tText('monitor.kind.instructions'),
  instruction_pdf: () => tText('monitor.kind.instruction_pdf'),
  brickset: () => tText('monitor.kind.brickset'),
  image_demand: () => tText('monitor.kind.bildbedarf'),
  images_reload: () => tText('monitor.kind.images_new_load'),
  followup: () => tText('monitor.kind.follow_up'),
  csv_sync: () => tText('monitor.kind.csv_sync'),
  brickowl: () => tText('monitor.kind.brickowl'),
  brickowl_ids: () => tText('monitor.kind.brickowl_ids'),
  prices: () => tText('monitor.kind.prices'),
  price_refresh: () => tText('monitor.kind.prices_reload'),
  image_followup: () => tText('monitor.kind.image_follow_up'),
  cleanup: () => tText('monitor.kind.cleanup'),
  cleanup_daily: () => tText('monitor.kind.cleanup_daily'),
  account_files: () => tText('monitor.kind.account_files'),
  revocation_list: () => tText('monitor.kind.revocation_list'),
  catalog_followup: () => tText('monitor.kind.catalog_catch_up'),
  parts_summary: () => tText('monitor.kind.parts_summary'),
  voucher_balances: () => tText('monitor.kind.voucher_balances'),
  sign_in_notices: () => tText('monitor.kind.sign_in_notices'),
};
/** @type {Record<string, () => string>} */
const STATUS_NAMES = {
  pending: () => tText('monitor.jobs.open'),
  running: () => tText('monitor.jobs.running'),
  error: () => tText('monitor.jobs.error'),
  cancelled: () => tText('monitor.jobs.cancelled'),
};
/** The name of a job kind in the UI language, already escaped; unknown ones stay as they are. */
export const kindName = (/** @type {string} */ kind) => (Object.hasOwn(KIND_NAMES, kind) ? KIND_NAMES[kind]() : kind);
/** The name of a job status in the UI language; unknown ones stay as they are. */
export const statusName = (/** @type {string} */ s) => (Object.hasOwn(STATUS_NAMES, s) ? STATUS_NAMES[s]() : s);
