/** The server's logger: modules call `log.info(…)` explicitly instead of a patched console, so a
 * log line is visible at its call site and nothing depends on load order. Installed (server.ts),
 * every line is a JSON line for Docker and log collectors and also goes into app_logs for the
 * admin; without it (tests, scripts) the line goes to the console as before. */
import { format } from 'node:util';
import * as logs from './repository/appLogs';
import { processWide } from './processWide';

export { requestContext } from './accountContext';
import { requestContext } from './accountContext';

/** No whitespace, no control characters or quotes. */
const ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const K = processWide('requestId', () => ({ sequence: 0 }));

/** Unfiltered, a client could write line breaks or foreign identifiers into the
 * log and fake entries. */
export function requestId(raw: unknown): string {
  const value = typeof raw === 'string' ? raw : '';
  if (ID_RE.test(value)) return value;
  K.sequence = (K.sequence + 1) % 1_679_616;
  return K.sequence.toString(36).padStart(4, '0');
}

type Level = 'debug' | 'info' | 'warn' | 'error';

/** Replaced in tests. */
export interface Output {
  out(row: string): void;
  err(row: string): void;
  now(): number;
}
const PROCESS: Output = {
  out: z => {
    process.stdout.write(z + '\n');
  },
  err: z => {
    process.stderr.write(z + '\n');
  },
  now: () => Date.now(),
};

type Querier = logs.Querier;

const MAX_TEXT = 4000;
const REPORT_GAP_MS = 60_000;

/** Large objects truncated before they travel through buffer and DB. */
function logText(a: unknown): string {
  if (typeof a === 'string') return a;
  if (a instanceof Error) return a.stack || a.message;
  try {
    const s = JSON.stringify(a);
    return s && s.length > MAX_TEXT ? s.substring(0, MAX_TEXT) + '…' : (s ?? String(a));
  } catch {
    return String(a);
  }
}

const isContext = (a: unknown): a is Record<string, unknown> =>
  typeof a === 'object' && a !== null && !Array.isArray(a) && !(a instanceof Error);

/** One call stays one line in app_logs and its viewer: a line break from a request or a foreign
 * response would otherwise fake a second entry. Here once, instead of at every call. */
export function oneLine(s: string): string {
  return s.replace(/\r?\n/g, ' ⏎ ').replace(/[\r\n]/g, '');
}

const PLACEHOLDER = /%[sdifjoOc%]/;

export function split(args: unknown[]): { message: string; context?: Record<string, unknown> } {
  const parts = [...args];
  let context: Record<string, unknown> | undefined;
  const last = parts[parts.length - 1];
  if (parts.length > 1 && isContext(last)) {
    context = last;
    parts.pop();
  }
  const error = parts.find((t): t is Error => t instanceof Error);
  if (error) context = { ...context, error: { name: error.name, message: error.message, stack: error.stack } };
  const plain = parts.map(t => (t instanceof Error ? t.message : t));
  // As console does it: placeholders in the first text take the following values.
  const text =
    plain.length > 1 && typeof plain[0] === 'string' && PLACEHOLDER.test(plain[0])
      ? format(...plain)
      : plain.map(logText).join(' ');
  const message = oneLine(text).substring(0, MAX_TEXT);
  return context ? { message, context } : { message };
}

interface State {
  output: Output;
  pool: Querier | null;
  pending: { level: string; message: string }[];
  timer: NodeJS.Timeout | null;
  failed: number;
  lastError: string;
  lastlyReported: number;
  reportTimer: NodeJS.Timeout | null;
  onCleanupTick: NodeJS.Timeout | null;
}
const P = processWide('log', () => ({ z: null as State | null }));
const pidTag = String(process.pid).slice(-4);

/** Fields in a fixed order. The keys are the documented line format (README) that log tools
 * of the operators read; they stay as they are. */
export function jsonRow(level: Level, args: unknown[], time: number, rid?: string): string {
  const { message, context } = split(args);
  return JSON.stringify({
    zeit: new Date(time).toISOString(),
    stufe: level,
    message,
    pid: process.pid,
    ...(rid ? { rid } : {}),
    ...(context ? { kontext: context } : {}),
  });
}

function writeError(count: number, e: unknown): void {
  if (!P.z) return;
  P.z.failed += count;
  P.z.lastError = e instanceof Error ? e.message : String(e);
  if (P.z.output.now() - P.z.lastlyReported >= REPORT_GAP_MS) {
    reportWriteError();
    return;
  }
  if (!P.z.reportTimer) {
    P.z.reportTimer = setTimeout(reportWriteError, REPORT_GAP_MS - (P.z.output.now() - P.z.lastlyReported));
    P.z.reportTimer.unref();
  }
}

/** Directly to stderr, not via log — otherwise the report about app_logs would go back into it. */
export function reportWriteError(): void {
  if (!P.z) return;
  if (P.z.reportTimer) {
    clearTimeout(P.z.reportTimer);
    P.z.reportTimer = null;
  }
  if (!P.z.failed) return;
  P.z.output.err(
    jsonRow('warn', [`app_logs: ${P.z.failed} row(s) not written`, { last_error: P.z.lastError }], P.z.output.now()),
  );
  P.z.failed = 0;
  P.z.lastlyReported = P.z.output.now();
}

export function emptyLog(): Promise<void> {
  if (!P.z?.pool || !P.z.pending.length) return Promise.resolve();
  const rows = P.z.pending.splice(0);
  return logs.writeLogRows(P.z.pool, rows).then(
    () => undefined,
    (e: unknown) => writeError(rows.length, e),
  );
}

export function logToDatabase(pool: Querier): void {
  if (!P.z) return;
  P.z.pool = pool;
  void emptyLog();
  if (P.z.onCleanupTick) clearInterval(P.z.onCleanupTick);
  P.z.onCleanupTick = setInterval(
    () => {
      logs.deleteOldLogRows(pool).catch((e: unknown) => writeError(0, e));
    },
    6 * 60 * 60 * 1000,
  );
  P.z.onCleanupTick.unref();
}

/** Last before closing the pool, so that the messages of the other
 * shutdown steps still land in app_logs; afterwards only stdout works. */
export async function stopLog(): Promise<void> {
  if (!P.z) return;
  if (P.z.timer) clearTimeout(P.z.timer);
  if (P.z.onCleanupTick) clearInterval(P.z.onCleanupTick);
  P.z.timer = P.z.onCleanupTick = null;
  await emptyLog();
  reportWriteError();
  P.z.pool = null;
}

/** app_logs keeps the previous text format; the log view reads it like that. Without a pool the
 * buffer would grow without limit; every line is on stdout anyway. */
function buffer(z: NonNullable<typeof P.z>, level: string, args: unknown[], rid: string | undefined): void {
  const { message, context } = split(args);
  const text = `[${pidTag}${rid ? '/' + rid : ''}] ${message}${context ? ' ' + logText(context) : ''}`;
  z.pending.push({ level, message: text.substring(0, MAX_TEXT) });
  if (z.pending.length > 500) z.pending.splice(0, z.pending.length - 500);
  if (z.timer) clearTimeout(z.timer);
  z.timer = setTimeout(() => {
    if (P.z) P.z.timer = null;
    void emptyLog();
  }, 1500);
}

/** Returns a function that restores the old state (tests). */
export function installLog(output: Output = PROCESS): () => void {
  P.z = {
    output,
    pool: null,
    pending: [],
    timer: null,
    failed: 0,
    lastError: '',
    lastlyReported: -Infinity,
    reportTimer: null,
    onCleanupTick: null,
  };
  return () => {
    if (P.z?.timer) clearTimeout(P.z.timer);
    if (P.z?.reportTimer) clearTimeout(P.z.reportTimer);
    if (P.z?.onCleanupTick) clearInterval(P.z.onCleanupTick);
    P.z = null;
  };
}

/** Without an installed sink the console is the output: tests read it, scripts print it. This
 * module is the only place in src/ that touches the console (test/layers.test.js). */
function emit(level: Level, args: unknown[]): void {
  if (!P.z) {
    console[level === 'info' ? 'log' : level](...args);
    return;
  }
  const rid = requestContext.getStore()?.rid;
  const row = jsonRow(level, args, P.z.output.now(), rid);
  (level === 'warn' || level === 'error' ? P.z.output.err : P.z.output.out)(row);
  buffer(P.z, level, args, rid);
}

export const log = {
  debug: (...args: unknown[]) => emit('debug', args),
  info: (...args: unknown[]) => emit('info', args),
  warn: (...args: unknown[]) => emit('warn', args),
  error: (...args: unknown[]) => emit('error', args),
};

/**
 * For the modules that still call console (src/account, src/images, routes/auth.ts, which other
 * work is changing): their lines reach the JSON log and app_logs too. Remove it once they call
 * `log`; Biome's noConsole lists exactly these files. Returns the function that restores console.
 */
export function forwardConsole(): () => void {
  const before = {
    log: console.log,
    debug: console.debug,
    info: console.info,
    warn: console.warn,
    error: console.error,
  };
  const to =
    (level: Level, name: keyof typeof before) =>
    (...args: unknown[]) => {
      if (P.z) emit(level, args);
      else before[name](...args);
    };
  console.log = to('info', 'log');
  console.debug = to('debug', 'debug');
  console.info = to('info', 'info');
  console.warn = to('warn', 'warn');
  console.error = to('error', 'error');
  return () => Object.assign(console, before);
}
