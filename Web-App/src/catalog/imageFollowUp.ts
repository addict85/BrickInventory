/** Hourly, the first one 30 s after startup (src/jobQueue/schedule.ts). */
import { logAndContinue, reportError } from '../infra/error';
import { setPartImageLocal, setMinifigImageLocal } from './catalogMaintenance';
import { NO_COLOR } from '../infra/validate';
import * as enrich from './partsEnrichment';
import { JobInterrupted, type JobContext, textPart } from '../jobQueue';
import { attempts } from '../infra/result';
import { imagesForFollowUp } from './imageState';
import type { CatalogContext } from './context';
import { log } from '../infra/log';

async function imageFollowUp(kx: CatalogContext, k: JobContext): Promise<void> {
  const { sets, parts: manualParts, minifigs: figsToFetch } = await imagesForFollowUp(kx);
  if (!sets.length && !manualParts.length && !figsToFetch.length) {
    await k.progress({ done: 0, total: 0, text: 'Alle Bilder gecacht', parts: [textPart('images_all_cached')] });
    return;
  }
  log.info(
    `[img-dl-bg] missing images: ${sets.length} set(s), ${manualParts.length} part(s), ${figsToFetch.length} Minifig(s)`,
  );
  let done = 0;
  const total = sets.length + manualParts.length + figsToFetch.length;
  await k.progress({
    done: 0,
    total: total,
    text: `${sets.length} Set(s), ${manualParts.length} Teil(e), ${figsToFetch.length} Minifig(s)`,
    parts: [textPart('images_found', { sets: sets.length, parts: manualParts.length, figs: figsToFetch.length })],
  });
  const tick = async () => {
    done++;
    if (done % 10 === 0 || done === total) {
      await k.progress({
        done,
        total,
        text: `${done} / ${total} geladen`,
        parts: [textPart('loaded', { n: done, total })],
      });
    }
    if (k.ended) throw new JobInterrupted();
  };
  for (const set_number of sets) {
    await enrich
      .downloadSetImages(kx, set_number)
      .catch((e: unknown) => reportError(`image-followup:${set_number}`, e));
    await tick();
  }
  for (const p of manualParts) {
    // An error leaves the part without an image; the next follow-up run tries again.
    const r = await attempts(
      'image-followup:download-image',
      enrich.downloadImage(kx, p.image_url, p.part_number, p.color_id ?? NO_COLOR, 'part'),
    );
    const local = r.ok ? r.value : null;
    if (local) {
      // Once into the catalog for all accounts. A write error aborts the run as with
      // the figures; the next one finds the file and writes it afterwards.
      await setPartImageLocal(kx, p.part_number, p.color_id ?? NO_COLOR, local);
      // Trigger the preview right away, otherwise it would stay at the original size
      // until the next restart.
      kx.images.createPreview(local).catch(logAndContinue('image-followup:create-preview'));
    }
    await tick();
  }
  for (const f of figsToFetch) {
    const r = await attempts(
      'image-followup:download-image',
      enrich.downloadImage(kx, f.image_url, f.fig_number, 0, 'minifig'),
    );
    const local = r.ok ? r.value : null;
    if (local) {
      // One row: since migration 0034 the catalog lists the figure exactly once. A
      // write error aborts the run; the next one finds the file and writes it afterwards.
      await setMinifigImageLocal(kx, f.fig_number, local);
      kx.images.createPreview(local).catch(logAndContinue('image-followup:create-preview'));
    }
    await tick();
  }
  await k.progress({ done: total, total, text: 'Alle Bilder gecacht', parts: [textPart('images_all_cached')] });
}

export { imageFollowUp };
