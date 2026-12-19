/** The Wanted XML import as a job: it creates parts, figures and sets and
 * asks Rebrickable on request — neither belongs in the web process. */
import type { Payload, JobContext } from '../jobQueue';
import { logAndContinue } from '../infra/error';
import type { CollectionContext } from './context';
import { parsedInput } from '../contract/input';
import { NewManualPart, NewManualMinifig } from '../contract/manualInput';

type WantedXmlInput = Extract<Payload<'csv_import'>, { source: 'wanted_xml' }>['input'];
type Options = NonNullable<Parameters<CollectionContext['wanted']['importWantedList']>[2]>;
type Report = Awaited<ReturnType<CollectionContext['wanted']['importWantedList']>>;
type FinishJob = CollectionContext['jobTracking']['finishJob'];

/** Progress to the waiting request and the job bar. The list reports synchronously, the writing is not:
 * every step goes through one chain, so the bar never shows a smaller number after a larger one, and a
 * failed display step holds up neither the import nor the next step. */
function progressBar(kx: CollectionContext, uid: number, e: WantedXmlInput, k: JobContext) {
  // Two flags: requested (for the chain) and running (for the abort).
  let jobRequested = false;
  let jobRunning = false;
  let chain: Promise<unknown> = Promise.resolve();
  const after = (where: string, step: () => Promise<unknown>) => {
    chain = chain.then(step).catch(logAndContinue(where));
  };
  let lastUsed = 0,
    lastPhase = '';
  const progress: NonNullable<Options['progress']> = state => {
    // At most five times per second, the last one of each phase always.
    const now = kx.clock.now();
    if (now - lastUsed >= 200 || state.done === state.total || state.phase !== lastPhase) {
      lastUsed = now;
      lastPhase = state.phase;
      const f = { ...state };
      after('wanted-import:progress', () => k.progress(f));
    }
    // Created on the FIRST write progress: before that the denominator is unknown.
    if (e.write && !jobRequested && state.phase === 'write') {
      jobRequested = true;
      after('wanted-import:job', async () => {
        jobRunning = await kx.jobTracking.startJob(uid, { total: state.total, current: e.fileName });
      });
    }
    if (jobRunning)
      after('wanted-import:job', () => kx.jobTracking.reportJob(uid, { done: state.done, total: state.total }, false));
  };
  return {
    progress,
    cancellation: async () => jobRunning && (await kx.jobTracking.isAborted(uid)),
    /** Waits for the chain first: otherwise the bar would still show "running" elsewhere. */
    close: async (details: Parameters<FinishJob>[1], rows?: Parameters<FinishJob>[2]) => {
      await chain;
      if (jobRunning) await kx.jobTracking.finishJob(uid, details, rows).catch(logAndContinue('wanted-import:job-end'));
    },
  };
}

/** The file is input like a request: the same schema checks it before the service sees it. */
function creators(kx: CollectionContext): NonNullable<Options['creator']> {
  return {
    part: (u, body) => kx.parts.addManualPart(u, parsedInput(NewManualPart, body)),
    minifig: (u, body) => kx.minifigs.addManualMinifig(u, parsedInput(NewManualMinifig, body)),
    // The purchase price is MAXPRICE from the file.
    set: (u, sn, quantity, condition, purchasePrice) =>
      kx.sets.acquireSet({ requester: u, setNumber: sn, quantity, purchasePrice, condition, ifPresent: 'aufstocken' }),
  };
}

/** One readable line per item for the bar's log. */
function logRows(report: Report): Parameters<FinishJob>[2] {
  return report.items.map(p =>
    p.outcome === 'created' || p.outcome === 'topped_up'
      ? { success: true, set_number: p.bl_id, action: p.outcome === 'created' ? 'added' : 'updated' }
      : p.reason_code
        ? {
            success: false,
            isWarning: p.outcome === 'open',
            set_number: p.bl_id,
            code: p.reason_code === 'number_unknown' ? 'wanted_number_unknown' : 'wanted_color_unknown',
            vars: { blColor: p.bl_color ?? '' },
          }
        : { success: false, isWarning: p.outcome === 'open', set_number: p.bl_id, error: p.reason || '' },
  );
}

async function importWantedXml(
  kx: CollectionContext,
  uid: number,
  e: WantedXmlInput,
  k: JobContext,
): Promise<Record<string, unknown>> {
  const bar = progressBar(kx, uid, e, k);
  try {
    const report = await kx.wanted.importWantedList(uid, e.xml, {
      preview: !e.write,
      viaRebrickable: e.viaRebrickable,
      ...(e.corrections ? { corrections: e.corrections } : {}),
      // An account's correction applies only to it; shared only what Rebrickable has confirmed.
      rememberNumber: (kind, rbId, blId, source) =>
        source === 'corrected'
          ? kx.bricklink.rememberOwnBlNumber(uid, kind, rbId, blId)
          : kx.bricklink.rememberBlNumber(kind, rbId, blId),
      progress: bar.progress,
      ...(e.write ? { cancellation: bar.cancellation } : {}),
      creator: creators(kx),
    });
    await bar.close(
      {
        ok: report.created + report.topped_up,
        // Open items are a note (⚠), neither created nor failed.
        warn: report.items.filter(p => p.outcome === 'open').length,
        error: report.failed,
        // The PROCESSED items, otherwise the bar would stop before the end.
        done: report.items.length,
        aborted: !!report.aborted,
      },
      logRows(report),
    );
    return { ...report };
  } catch (f) {
    // The bar MUST be closed, even after an error, otherwise it would show everywhere
    // an import that no longer exists.
    await bar.close({ ok: 0, error: 0, done: 0, aborted: true });
    throw f;
  }
}

export { importWantedXml };
