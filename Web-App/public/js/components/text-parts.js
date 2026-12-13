// The server's sentences as codes (`TextPart`, src/contract/management.ts): the words live only in the
// language files, so a tile or a job's progress reads in the user's language.
import { tRaw } from '../../i18n.js';
import { counted } from '../generic/format.js';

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
  updated_errors: w =>
    tRaw('monitor.sub.updated_errors', { ...w, err: counted('common.n_errors', Number(w?.err) || 0) }),
  percent: w => tRaw('monitor.sub.percent', w),
  megabytes: w => tRaw('monitor.sub.megabytes', w),
  instruction_pending: w => tRaw('monitor.sub.instruction_pending', w),
  images_found: w =>
    tRaw('monitor.sub.images_found', {
      sets: counted('common.n_sets', Number(w?.sets) || 0),
      parts: counted('common.n_parts', Number(w?.parts) || 0),
      figs: counted('common.n_minifigs', Number(w?.figs) || 0),
    }),
  loaded: w => tRaw('monitor.sub.loaded', w),
  images_all_cached: () => tRaw('monitor.sub.images_all_cached'),
  // The catalog load's steps on the start screen, the monitor and the job list (src/catalogSync/csvSync.ts).
  csv_colors: () => tRaw('startup.step.csv_colors'),
  csv_part_categories: () => tRaw('startup.step.csv_part_categories'),
  csv_parts: () => tRaw('startup.step.csv_parts'),
  csv_sets: () => tRaw('startup.step.csv_sets'),
  csv_themes: () => tRaw('startup.step.csv_themes'),
  csv_inventories: () => tRaw('startup.step.csv_inventories'),
  csv_inventory_parts: () => tRaw('startup.step.csv_inventory_parts'),
  csv_inventory_minifigs: () => tRaw('startup.step.csv_inventory_minifigs'),
  csv_downloading: () => tRaw('startup.step.csv_downloading'),
  csv_importing: () => tRaw('startup.step.csv_importing'),
  csv_rows: w => tRaw('startup.step.csv_rows', w),
  catalog_not_loaded: () => tRaw('startup.step.catalog_not_loaded'),
  ready_cached: () => tRaw('startup.step.ready_cached'),
  ready: () => tRaw('startup.step.ready'),
  db_init: () => tRaw('startup.step.db_init'),
  catalog_loading: () => tRaw('startup.step.catalog_loading'),
  image_pass: w => tRaw('monitor.sub.image_pass', w),
  image_not_loaded: w => tRaw('monitor.sub.image_not_loaded', w),
  image_no_preview: w => tRaw('monitor.sub.image_no_preview', w),
  image_known_missing: w => tRaw('monitor.sub.image_known_missing', w),
  image_without_number: w => tRaw('monitor.sub.image_without_number', w),
  image_set_aside: w => tRaw('monitor.sub.image_set_aside', w),
  image_without_entry: w => tRaw('monitor.sub.image_without_entry', w),
  cloudflare_wait: w => tRaw('monitor.sub.cloudflare_wait', w),
  cloudflare_tomorrow: () => tRaw('monitor.sub.cloudflare_tomorrow'),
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
