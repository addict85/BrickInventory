// The server's sentences as codes (`TextPart`, src/contract/management.ts): the words live only in the
// language files, so a tile or a job's progress reads in the user's language.
import { tRaw } from '../i18n.js';

/** One spelled-out key per server code, so every key can be found by searching. */
/** @type {Record<string, (w?: Record<string, string | number>) => string>} */
const TEXTS = {
  part_mapped: w => tRaw('monitor.sub.part_mapped', w),
  // At 0 the plural form said "all 0 …".
  all_mapped: w => tRaw(Number(w?.n) === 0 ? 'monitor.sub.nothing_to_map' : 'monitor.sub.all_mapped', w),
  pending: w => tRaw('monitor.sub.pending', w),
  all_done: w => tRaw('monitor.sub.all_done', w),
  none_pending: w => tRaw('monitor.sub.none_pending', w),
  retry_ready: w => tRaw('monitor.sub.retry_ready', w),
  wait_tomorrow: w => tRaw('monitor.sub.wait_tomorrow', w),
  images_loading: w => tRaw('monitor.sub.images_load', w),
  images_open: w => tRaw('monitor.sub.images_open', w),
  imgs_cached: w => tRaw(Number(w?.n) === 0 ? 'monitor.sub.none_images' : 'monitor.sub.imgs_cached', w),
  catalog_queue: w => tRaw('monitor.sub.catalog_queue', w),
  never_ran: w => tRaw('monitor.sub.never_ran', w),
  no_run: w => tRaw('monitor.sub.no_run', w),
  new_search: w => tRaw('monitor.sub.new_search', w),
  reloaded: w => tRaw('monitor.sub.new_loaded', w),
  pdf_running: w => tRaw('monitor.sub.pdf_running', w),
  pdf_ready: w => tRaw('monitor.sub.pdf_ready', w),
  no_active: w => tRaw('monitor.sub.no_active', w),
  holding: w => tRaw('monitor.sub.stock', w),
  starting: () => tRaw('monitor.starting'),
  updated_errors: w => tRaw('monitor.sub.updated_errors', w),
  percent: w => tRaw('monitor.sub.percent', w),
  megabytes: w => tRaw('monitor.sub.megabytes', w),
  instruction_pending: w => tRaw('monitor.sub.instruction_pending', w),
  images_found: w => tRaw('monitor.sub.images_found', w),
  loaded: w => tRaw('monitor.sub.loaded', w),
  images_all_cached: () => tRaw('monitor.sub.images_all_cached'),
  // Data, not a sentence: a job's error or pause reason.
  text: w => String(w?.text ?? ''),
};

/** The parts joined; an unknown code (a newer server) shows as itself rather than vanishing.
 * @param {{ code: string, values?: Record<string, string | number>, ago?: string }[] | null | undefined} parts */
export function textFromParts(parts) {
  const one = (/** @type {string} */ code, /** @type {Record<string, string | number> | undefined} */ values) =>
    Object.hasOwn(TEXTS, code) ? /** @type {NonNullable<(typeof TEXTS)[string]>} */ (TEXTS[code])(values) : code;
  return (parts ?? []).map(p => (p.ago ? `${one(p.ago, undefined)} ` : '') + one(p.code, p.values)).join(' · ');
}
