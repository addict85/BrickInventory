import fsp from 'node:fs/promises';
import path from 'node:path';
import { MINIFIG_IMAGES_DIR } from '../../infra/appPaths';
import { logAndContinue, reportError } from '../../infra/error';
import { type Payload, checkAbort, type JobRun } from '../../jobQueue';
import { pdfFilePath } from './pdfJobs';
import { drawPdfInThread, type PdfPart } from './pdfDrawing';
import { NO_COLOR } from '../../contract/input';
import { normalizeSetNumber, possibleSetNumber } from '../../contract/setNumber';
import type { InstructionsContext } from '../context';
import { log } from '../../infra/log';

/** Fetch missing images first, then draw in a thread of its own. */
type PdfPayload = Payload<'pdf'>;

const isMinifig = (p: PdfPart) => !!p.is_fig || String(p.part_number).startsWith('fig-');
const cdnAddress = (url: string) => {
  const raw = url.match(/\/api\/v2\/img-proxy\?url=(.+)/)?.[1];
  return raw ? decodeURIComponent(raw) : url;
};

/** Only verified image sources from the catalog (src/catalogSync/imageState.ts).
 * @internal only tests read it */
export const imagesFromCatalog = (k: InstructionsContext, parts: PdfPart[]) =>
  k.catalogSync.imagesFromCatalog(parts, isMinifig);

async function minifigsWithoutAddress(k: InstructionsContext, parts: PdfPart[]) {
  for (const p of parts.filter(
    p => isMinifig(p) && !p.image_url && !p.image_local && /^fig-\d{1,8}$/.test(p.part_number),
  )) {
    try {
      const info = await k.externalSources.sources.getMinifigInfo(p.part_number);
      if (!info?.image_url) continue;
      p.image_url = info.image_url;
      await k.catalogPieces
        .rememberMinifigImageAddress(p.part_number, info.image_url)
        .catch(logAndContinue('pdf:remember-fig-image'));
    } catch (e) {
      reportError('pdf:fetch-fig-image', e);
    }
  }
}

/** Figure images were stored on disk under two spellings; remember the one found. */
async function minifigsOnDisk(k: InstructionsContext, parts: PdfPart[]) {
  for (const p of parts.filter(p => isMinifig(p) && !p.image_local && p.image_url)) {
    const cdn = cdnAddress(p.image_url || '');
    const ext = ((cdn.split('.').pop() || '').split('?')[0] || 'jpg').substring(0, 4).toLowerCase();
    for (const name of [
      `${p.part_number.replace(/[^a-z0-9-]/gi, '_')}.${ext}`,
      `${p.part_number.replace(/[^a-z0-9]/gi, '_')}.${ext}`,
      `fig_${p.part_number.replace(/[^a-z0-9]/gi, '_')}.${ext}`,
    ]) {
      const found = await fsp.access(path.join(MINIFIG_IMAGES_DIR, name)).then(
        () => true,
        () => false,
      );
      if (!found) continue;
      p.image_local = `/images/minifigs/${name}`;
      await k.catalogPieces
        .setMinifigImageLocal(p.part_number, p.image_local)
        .catch(logAndContinue('pdf:remember-fig-image-path'));
      break;
    }
  }
}

async function createPdf(k: InstructionsContext, n: PdfPayload, run?: JobRun): Promise<void> {
  const { job_id: jobId, user_id: uid, sets = [], parts = [] } = n;
  const target = pdfFilePath(jobId);
  if (!target) throw new Error(`invalid job id ${jobId}`);
  const setNumbers = [...new Set(sets.map(s => normalizeSetNumber(s?.set_number ?? '')).filter(possibleSetNumber))];
  // Wait in case another process is loading the same images — otherwise they would be missing from the PDF.
  for (const sn of setNumbers) {
    checkAbort(run);
    await k.catalogSync.loadSetImages(sn, true).catch(logAndContinue(`pdf:images ${sn}`));
  }
  await imagesFromCatalog(k, parts);
  await minifigsWithoutAddress(k, parts);
  await minifigsOnDisk(k, parts);
  // Whatever is still missing then (part not in the set catalog, different color), one by one.
  for (const p of parts.filter(p => !p.image_local && p.image_url)) {
    checkAbort(run);
    const minifig = isMinifig(p);
    const local = await k.catalogSync
      .downloadImage(
        cdnAddress(p.image_url!),
        p.part_number,
        minifig ? 0 : (p.color_id ?? NO_COLOR),
        minifig ? 'minifig' : 'part',
      )
      .catch(logAndContinue(`pdf:image ${p.part_number}`));
    if (!local) continue;
    p.image_local = local;
    await (minifig
      ? k.catalogPieces.setMinifigImageLocal(p.part_number, local)
      : k.catalogPieces.setPartImageLocal(p.part_number, p.color_id ?? NO_COLOR, local)
    ).catch(logAndContinue(`pdf:image-path ${p.part_number}`));
  }
  const withImage = parts.filter(p => p.image_local).length;
  if (withImage < parts.length) log.info(`[PDF job] ${jobId}: ${withImage}/${parts.length} images present`);

  checkAbort(run);
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await drawPdfInThread(sets, parts, target, n.language);
  log.info(`[PDF job] ${jobId} done for account ${uid}`);
}

async function pdfGivenUp(n: PdfPayload, error: string): Promise<void> {
  log.error(`[PDF job] ${n.job_id} error:`, error);
}

export { createPdf, pdfGivenUp };
