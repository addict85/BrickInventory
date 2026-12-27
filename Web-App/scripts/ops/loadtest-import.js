'use strict';

// The catalog CSV of the load test and the import that is measured beside the lists.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const { fork } = require('node:child_process');

/**
 * The catalog import of inventory_parts in its own process, as the jobs service forks it.
 * @param {number} rows
 * @param {Record<string, string>} access  the jobs roles (environmentOf)
 * @returns {Promise<{ ok: boolean, seconds: number, error?: string }>}
 */
async function catalogImport(rows, access) {
  const { DATA_DIR } = require(path.join(ROOT, 'dist/src/infra/appPaths.js'));
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, 'inventory_parts.csv.tmp');
  const out = fs.createWriteStream(file);
  out.write('inventory_id,part_num,color_id,quantity,is_spare,img_url\n');
  for (let i = 0; i < rows; i++)
    if (!out.write(`${1 + Math.floor(i / 40)},${3000 + (i % 900)},${i % 60},${1 + (i % 4)},f,\n`))
      await new Promise(r => out.once('drain', r));
  await new Promise(r => out.end(r));
  const t0 = Date.now();
  return new Promise(resolve => {
    const worker = fork(path.join(ROOT, 'dist/jobs/csvImportWorker.js'), [], { env: { ...process.env, ...access } });
    /** @type {string | undefined} */
    let failure;
    worker.on('message', (/** @type {any} */ m) => {
      if (m?.type === 'error') failure = String(m.error);
    });
    worker.on('exit', code => {
      fs.rmSync(file, { force: true });
      const seconds = (Date.now() - t0) / 1000;
      resolve(
        code === 0 && !failure ? { ok: true, seconds } : { ok: false, seconds, error: failure ?? `exit ${code}` },
      );
    });
    worker.send({ task: 'inventory_parts' });
  });
}

module.exports = { catalogImport };
