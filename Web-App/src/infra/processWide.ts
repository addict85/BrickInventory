/** State that belongs to the process, not an access; areas keep the rest in compartments so two accesses
 * in one process do not deceive each other. Each entry names its reason in REASONS. Not in here: the limits per
 * address of src/http/addressLimit.ts keep their counters in express-rate-limit, so every process counts its own. */
import { Compartments } from './cache';

export const REASONS = {
  accountLimit: 'the slots counted across processes live as advisory locks on this process’s own connection',
  pageQueue: 'the database pool belongs to this process; one account’s heavy reads wait for it here',
  cdnQueue: 'the CDN connections of the image proxy belong to this process; one account’s fetches wait here',
  pdfProcess: 'child processes share this machine’s memory; every access waits for the same few places',
  pdfBudget: 'pdf-lib’s decoder is one class per process; its limit and the running budget belong there',
  loginFallback: 'fallback of the sign-in throttle while the database is stuck: counts without it',
  tokenLock: 'shortcut of the failed-attempt lock per address; count and lock are read from the database',
  serverProofProbe: 'one look at the certificate this machine shows, shared by the proofs asked for at that moment',
  imageCacheGrowth: 'the image cache is a folder on this machine’s disk, whichever access fills it',
  config: 'the process environment, read once at startup and handed on as k.config',
  bcrypt: 'the worker threads and their queue belong to this process; every access shares its cores',
  appVersion: 'version.json of the build this process runs from',
  dataKey: 'the data key comes from the machine’s environment or a file, not from an access',
  log: 'stdout and the buffer to app_logs belong to the process; every log line passes through',
  requestId: 'running id per request of this process, for the log only',
  tlsState: 'the certificate is a file on this machine; read again when it changes',
  assetStamp: 'stamp of the files in the web root, the same for every access',
  commonPasswords: 'list shipped next to the code, immutable',
  baseUrlReported: 'one warning per area and process, otherwise it would flood the log',
  cspReport: 'throttle of CSP reports: it protects this process’s log, whichever access',
  openStreams: 'open SSE responses of this process; shutdown ends them',
  accessListeners: 'open streams of this process listen for the end of their access',
  attestationRoots: 'certificate roots from the configuration, the same for every access',
  indexHtml: 'index.html is on disk once; the design is remembered briefly instead of asked per page',
  metrics: 'counters and series of this process: every process is scraped on its own (/metrics)',
  dataDirs: 'folders on this machine’s disk: created once, whichever access writes into them',
  placeholderImage:
    'content of a file in the web root, the same for every access and needed dozens of times while scrolling',
} as const;

const compartments = new Compartments();

export function processWide<T>(name: keyof typeof REASONS, create: () => T): T {
  return compartments.slot(name, create);
}
