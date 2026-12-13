/** A process of its own for the catalog import, so the import's large heap
 * does not hit the job process. The work is done by src/catalogSync/csvImport.ts. */
import { errorMessage, logAndContinue } from '../src/infra/error';
import * as wantedRead from '../src/wanted/readPort';
import { createImportAccess, createCatalogImports, csvRow } from '../src/catalogSync';
import { log } from '../src/infra/log';
import { config } from '../src/infra/config';

// Started without fork() (by hand, in a test) there is no IPC channel, and process.send would throw.
function post(msg: Record<string, unknown>) {
  if (typeof process.send === 'function') process.send(msg);
  else log.error('[csv-worker] no IPC channel — message dropped:', JSON.stringify(msg).slice(0, 200));
}

// A process of its own: like server.ts it reads the configuration at its start.
const db = createImportAccess(config());
const pool = db.pool;
const TASKS = createCatalogImports(db, post, wantedRead);

type Task = keyof typeof TASKS;

// The error is already reported; a second one while closing does not hold up the exit.
async function endWithError() {
  await pool.end().catch(logAndContinue('csv-worker:end'));
  process.exit(1);
}

process.on('message', async (msg: { task?: string } | null) => {
  const task = String(msg?.task);
  // What arrives via IPC is checked by no compiler: without this check
  // TASKS['constructor']() would be an empty "success" that sets the daily marker.
  if (!Object.hasOwn(TASKS, task)) {
    // Goes to the server log, not a user message.
    post({ type: 'error', task, error: `unknown task: ${task}` });
    return endWithError();
  }
  try {
    const total = await TASKS[task as Task]();
    post({ type: 'done', filename: task, total });
    post({ type: 'complete', task });
    await pool.end();
    process.exit(0);
  } catch (e) {
    post({ type: 'error', task, error: errorMessage(e) });
    await endWithError();
  }
});

// For test/collection/csv-import-db.test.js; in operation it runs exclusively via fork().
export { TASKS, csvRow };
