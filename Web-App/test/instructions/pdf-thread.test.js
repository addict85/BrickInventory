/**
 * The parts list is drawn in its own thread: the PDF arises, and the main thread only hands the job
 * over. pdfkit draws synchronously; in the primary worker, which also answers requests, every request
 * otherwise stood still while a long list was being drawn. Checked by the worker that carries the
 * job, not by a pause in milliseconds: under load a timer pause grew without any drawing on the
 * main thread.
 *
 * Counter-check (30.11.2026): drawPdfInThread() calls buildPdf() directly → red “the PDF is drawn in a
 * worker thread” (no worker started).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const threads = require('node:worker_threads');

const _req = require('../helpers/sources').buildAndRequire();
const { drawPdfInThread } = _req('src/instructions/pdf/pdfDrawing.js');

test('the PDF is drawn in a worker thread, the main thread only hands it over', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-thread-'));
  /** @type {number[]} */
  const started = [];
  const Original = threads.Worker;
  threads.Worker = class extends Original {
    constructor(/** @type {any[]} */ ...args) {
      // @ts-expect-error the spread keeps the original signature
      super(...args);
      started.push(args[1]?.workerData?.parts?.length);
    }
  };
  t.after(() => {
    threads.Worker = Original;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const parts = Array.from({ length: 6000 }, (_, i) => ({
    part_number: `p${i}`,
    part_name: `Teil ${i}`,
    color_id: 1,
    color_name: 'Rot',
    color_hex: 'C91A09',
    quantity: 1 + (i % 3),
  }));
  const target = path.join(dir, 'list.pdf');
  await drawPdfInThread([{ set_number: '1-1' }], parts, target);
  assert.equal(fs.readFileSync(target).subarray(0, 5).toString(), '%PDF-');
  assert.deepEqual(started, [6000], 'the PDF is drawn in a worker thread, with the whole list');
});
