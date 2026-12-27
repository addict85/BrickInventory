/** The PDF process (pdfProcess.ts): one task, one answer, then it ends. */
import fs from 'node:fs';
import { combineVouchers } from './pdfExport';
import { readUploadedPdf } from './pdfReader';
import type { PdfAnswer, PdfAnswers, PdfTask } from './pdfProcess';
import { errorMessage, withoutMissingFile } from '../infra/error';

/** The IPC channel hands on typed arrays; the parsers use Buffer methods. */
const asBuffer = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength);

function work(task: PdfTask): Promise<PdfAnswers[PdfTask['kind']]> {
  if (task.kind === 'read') return readUploadedPdf(asBuffer(task.data));
  return combineVouchers(task.vouchers.map(g => ({ ...g, pdf: g.pdf && asBuffer(g.pdf) })));
}

process.once('message', (task: PdfTask) => {
  void work(task)
    .then(
      (result): PdfAnswer => ({ ok: true, result }),
      (e: unknown): PdfAnswer => ({ ok: false, error: errorMessage(e) }),
    )
    .then(answer => process.send?.(answer, () => process.exit(0)));
});
process.once('disconnect', () => process.exit(0));

// If the container runs out of memory before the limit bites, the kernel ends this process, not the server.
// Without /proc there is nothing to set.
fs.promises.writeFile('/proc/self/oom_score_adj', '1000').catch(withoutMissingFile('voucher-pdf:oom'));
