/** Everything that parses a user's PDF runs in a process of its own: a worker thread shares the web process's
 * memory for buffers, and a file made for it could take the server down. The child gets the documents only,
 * no secrets, and is killed over its memory or time limit. */
import { fork, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT } from '../infra/appPaths';
import { bareEnvironment } from '../infra/config';
import { failDomain } from '../infra/errorTexts';
import { log } from '../infra/log';
import { processWide } from '../infra/processWide';
import type { ExportVoucher, combineVouchers } from './pdfExport';
import type { PdfReadResult } from './pdfReader';

export type PdfTask = { kind: 'read'; data: Uint8Array } | { kind: 'export'; vouchers: ExportVoucher[] };
export interface PdfAnswers {
  read: PdfReadResult;
  export: Awaited<ReturnType<typeof combineVouchers>>;
}
export type PdfAnswer = { ok: true; result: PdfAnswers[PdfTask['kind']] } | { ok: false; error: string };

/** @internal only tests read it */
export const LIMITS = {
  /** Resident memory; an idle child has about 100 MB. */
  memoryKb: 512 * 1024,
  /** Startup and waiting for a CPU included. */
  timeMs: { read: 30_000, export: 60_000 },
  /** Children at once; further documents wait, up to `waiting`. */
  running: 2,
  waiting: 20,
  /** Of one account, running and waiting together: one PDF being read and one export. */
  perAccount: 2,
};
const WATCH_MS = 25;

const queue = () =>
  processWide('pdfProcess', () => ({ running: 0, waiting: [] as (() => void)[], accounts: new Map<number, number>() }));

/** The account's own places, apart from those of accountGate(): that gate opens again as soon as the client hangs up,
 * while its document stays in line here. Sending and hanging up in a loop would fill the line for every account. */
async function asAccount<T>(account: number, work: () => Promise<T>): Promise<T> {
  const { accounts } = queue();
  const taken = accounts.get(account) ?? 0;
  if (taken >= LIMITS.perAccount) failDomain('too_many', 'upload_running');
  accounts.set(account, taken + 1);
  try {
    return await work();
  } finally {
    const left = (accounts.get(account) ?? 1) - 1;
    if (left) accounts.set(account, left);
    else accounts.delete(account);
  }
}

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const q = queue();
  if (q.running < LIMITS.running) q.running++;
  else {
    if (q.waiting.length >= LIMITS.waiting) failDomain('unavailable', 'server_busy');
    await new Promise<void>(r => q.waiting.push(r));
  }
  try {
    return await work();
  } finally {
    // The place passes straight to the next one.
    const next = q.waiting.shift();
    if (next) next();
    else q.running--;
  }
}

/** @returns null if the child gave no answer: over its limit, or it broke on the document */
export function inPdfProcess<K extends PdfTask['kind']>(
  account: number,
  task: PdfTask & { kind: K },
): Promise<PdfAnswers[K] | null> {
  return asAccount(account, () => inTurn(() => runChild(task))) as Promise<PdfAnswers[K] | null>;
}

const ENTRY = __filename.replace(/pdfProcess(\.[jt]s)$/, 'pdfWorker$1');
const CODE = path.resolve(__dirname, '..', '..');

/** The child shares the server's user, so the file rights alone would let a document that takes over a parser read
 * the data key or call out. Node's permission model leaves it the program itself and its own memory score: no other
 * file, no network, no further process. */
const SANDBOX = [
  '--permission',
  `--allow-fs-read=${CODE}`,
  `--allow-fs-read=${path.join(CODE, '..', 'node_modules')}`,
  `--allow-fs-read=${path.join(CODE, '..', 'assets')}`,
  '--allow-fs-write=/proc/self/oom_score_adj',
];

function runChild(task: PdfTask): Promise<PdfAnswers[PdfTask['kind']] | null> {
  return new Promise(done => {
    const env: NodeJS.ProcessEnv = { ...bareEnvironment(), APP_ROOT };
    const child = fork(ENTRY, [], {
      env,
      execArgv: [
        ...process.execArgv,
        '--max-old-space-size=256',
        ...SANDBOX,
        // The coverage run's own output, written at the child's exit.
        ...(env.NODE_V8_COVERAGE ? [`--allow-fs-write=${env.NODE_V8_COVERAGE}`] : []),
      ],
      serialization: 'advanced',
    });
    let answer: PdfAnswer = { ok: false, error: 'ended without an answer' };
    const stop = (reason: string) => {
      answer = { ok: false, error: reason };
      child.kill('SIGKILL');
    };
    const clock = setTimeout(() => stop('time limit'), LIMITS.timeMs[task.kind]);
    const watch = watchMemory(child, () => stop('memory limit'));
    child.on('message', (m: PdfAnswer) => {
      answer = m;
    });
    const finish = () => {
      clearTimeout(clock);
      clearInterval(watch);
      if (!answer.ok) log.warn(`[voucher-pdf] ${task.kind}: ${answer.error}`);
      done(answer.ok ? answer.result : null);
    };
    child.on('error', e => {
      answer = { ok: false, error: e.message };
      // A child that never started sends no 'close'.
      if (child.pid === undefined) finish();
    });
    child.on('close', finish);
    child.send(task, e => {
      if (e) log.warn(`[voucher-pdf] ${task.kind}: ${e.message}`);
    });
  });
}

/** Node has no limit for buffers, so the kernel's number is watched. Without /proc (macOS, Windows:
 * development only) the time limit and the unpacking budget remain. */
function watchMemory(child: ChildProcess, over: () => void): NodeJS.Timeout {
  return setInterval(() => {
    fs.promises.readFile(`/proc/${child.pid}/status`, 'latin1').then(
      s => {
        if (Number(/^VmRSS:\s+(\d+) kB$/m.exec(s)?.[1] ?? 0) > LIMITS.memoryKb) over();
      },
      () => undefined,
    );
  }, WATCH_MS);
}
