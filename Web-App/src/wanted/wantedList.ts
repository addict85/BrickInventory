/** Import a BrickLink wanted list: read (wantedParser), resolve
 * (wantedResolution), write (wantedWriter). The file carries BL numbers,
 * the inventory lists RB numbers. */
import { readWantedList, type WantedKind, type WantedItem } from './wantedParser';
import {
  resolveLocally,
  resolveViaRebrickable,
  applyCorrections,
  backfillColors,
  describeItem,
  type Resolution,
  type Correction,
  type WantedProgress,
} from './wantedResolution';
import type { RebrickableAbort } from './wantedResolution';
import { reportRow, writeItem, type ItemResult, type WriteOptions } from './wantedWriter';
import type { WantedContext } from './context';

export interface WantedReport {
  parsed: number;
  foreign_types: Record<string, number>;
  without_number: number;
  levels: Record<string, number>;
  color_pending: number;
  /** With BL numbers, so that they can be looked up. */
  open: { bl_id: string; kind: WantedKind; bl_color: number | null }[];
  rebrickable?: { asked: number; found: number; filter_ineffective: boolean; aborted?: RebrickableAbort };
  /** `rejected`: corrections whose item did not match — then a different
   * file was chosen. They are NAMED, not skipped. */
  corrections?: { applied: number; rejected: Correction[] };
  created: number;
  topped_up: number;
  failed: number;
  /** true = NOTHING was written. */
  preview: boolean;
  /** The numbers above apply to what happened until the abort. */
  aborted?: boolean;
  /** So that the preview shows what WOULD be created, even if the file names no
   * condition. */
  default_condition: 'N' | 'U';
  items: ItemResult[];
}

function countLevels(up: Resolution[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const a of up) if (a.confidence) counts[a.confidence] = (counts[a.confidence] ?? 0) + 1;
  return counts;
}

/** The corrections after resolving, because they override it; before counting,
 * because the report would otherwise name numbers from before the correction. */
async function resolveCompletely(k: WantedContext, item: WantedItem[], uid: number, opt: WantedOptions) {
  let up = await resolveLocally(k, item, uid);
  let rebrickable: WantedReport['rebrickable'];
  if (opt.viaRebrickable) {
    const r = await resolveViaRebrickable(k, up, 250, opt.progress);
    up = r.up;
    rebrickable = {
      asked: r.asked,
      found: r.found,
      filter_ineffective: r.filterIneffective,
      ...(r.aborted ? { aborted: r.aborted } : {}),
    };
  }
  let corrections: WantedReport['corrections'];
  if (opt.corrections?.length) {
    const corrected = applyCorrections(up, opt.corrections);
    up = await backfillColors(k, corrected.up);
    corrections = { applied: corrected.applied, rejected: corrected.rejected };
  }
  return { up, rebrickable, corrections };
}

export interface WantedOptions extends WriteOptions {
  preview?: boolean;
  viaRebrickable?: boolean;
  corrections?: Correction[];
  /** Is called SYNCHRONOUSLY and must not throw. */
  progress?: (state: WantedProgress) => void;
  /** The bar in the UI carries a cross; without this question it would have a
   * cancel button that lies. */
  cancellation?: () => Promise<boolean>;
  /** Before an item is written; what it throws ends the import. */
  beforeItem?: () => Promise<void>;
  /** The process ends: stop after the item at hand. */
  stopping?: () => boolean;
}

/** Asked every tenth item, not in the preview. */
async function cancelledAt(opt: WantedOptions, seq: number): Promise<boolean> {
  return !!opt.cancellation && !opt.preview && seq >= 0 && (seq + 1) % 10 === 0 && (await opt.cancellation());
}

async function writeRow(
  uid: number,
  a: Parameters<typeof writeItem>[1],
  rbId: string,
  opt: WantedOptions,
  row: ReturnType<typeof reportRow>,
  report: WantedReport,
): Promise<void> {
  try {
    const how = await writeItem(uid, a, rbId, opt);
    if (how === 'created') report.created++;
    else report.topped_up++;
    row.outcome = how;
  } catch (e: unknown) {
    report.failed++;
    row.outcome = 'error';
    row.reason = e instanceof Error ? e.message : String(e);
  }
}

export async function importWantedList(
  k: WantedContext,
  uid: number,
  xml: string,
  opt: WantedOptions = {},
): Promise<WantedReport> {
  const read = readWantedList(xml);
  const { up, rebrickable, corrections } = await resolveCompletely(k, read.items, uid, opt);

  const report: WantedReport = {
    parsed: read.items.length,
    foreign_types: read.foreignTypes,
    without_number: read.withoutNumber,
    levels: countLevels(up),
    color_pending: up.filter(a => a.colorPending).length,
    open: up
      .filter(a => a.rbId === null)
      .map(a => ({ bl_id: a.items.blId, kind: a.items.kind, bl_color: a.items.blColor })),
    ...(rebrickable ? { rebrickable } : {}),
    ...(corrections ? { corrections } : {}),
    created: 0,
    topped_up: 0,
    failed: 0,
    preview: !!opt.preview,
    default_condition: await k.settings.userDefaultCondition(uid),
    items: [],
  };

  let seq = -1;
  const reportProgress = () => opt.progress?.({ phase: 'write', done: seq + 1, total: up.length });

  for (const a of up) {
    // The tick counts over ALL items, otherwise it would depend on how many were resolvable.
    if (opt.stopping?.() || (await cancelledAt(opt, seq))) {
      report.aborted = true;
      break;
    }
    // An own binding: TypeScript does not narrow `a.rbId` via a helper variable.
    const rbId = a.rbId;
    const open = rbId === null || a.colorPending;
    seq++;
    const row = reportRow(a);
    if (rbId === null || a.colorPending || opt.preview) {
      // In the preview "created" means "would be created".
      if (open) row.outcome = 'open';
      report.items.push(row);
      // A skipped item is done too, otherwise the bar would stand still.
      reportProgress();
      continue;
    }

    await opt.beforeItem?.();
    await writeRow(uid, a, rbId, opt, row, report);
    report.items.push(row);
    // After success AND failure, otherwise the bar would stand still on errors.
    reportProgress();
  }

  await describeRows(k, report.items, up);
  return report;
}

/** After writing too: the dialog redraws the same table with the
 * response and would otherwise show empty cells. */
async function describeRows(k: WantedContext, rows: ItemResult[], up: Resolution[]): Promise<void> {
  const description = await describeItem(k, up);
  rows.forEach((row, i) => {
    const b = description.get(i);
    if (!b) return;
    row.name = b.name;
    row.image = b.image;
    row.name_guessed = b.guessed;
  });
}
