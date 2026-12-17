/** Open event streams of this process: they never end by themselves, so shutdown closes them
 * here first, or httpServer.close() would wait for them until its deadline. */
import { processWide } from '../infra/processWide';

/** What is needed here from an open response. */
interface Stream {
  writableEnded?: boolean;
  write(s: string): unknown;
  end(): unknown;
  on?(e: 'close', f: () => void): unknown;
}

const _open = processWide('openStreams', () => new Set<Stream>());

/** @returns function for unsubscribing — call it in the route's cleanup path. */
export function registerSse(res: Stream): () => void {
  _open.add(res);
  // If the client disconnects without the route cleaning up, a dead entry would remain.
  res.on?.('close', () => _open.delete(res));
  return () => {
    _open.delete(res);
  };
}

/** BEFORE `httpServer.close()`: open streams never end by themselves. */
export function closeAllSse(): number {
  const count = _open.size;
  for (const res of [..._open]) {
    try {
      if (!res.writableEnded) res.write('event: shutdown\ndata: {"reason":"shutdown"}\n\n');
      res.end();
    } catch (_) {
      /* Response was already dead — only the entry has to go */
    }
    _open.delete(res);
  }
  return count;
}
