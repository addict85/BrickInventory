/** An event stream (SSE) for a route: headers, heartbeat, a watch over the access and an end that clears everything
 * exactly once. Every stream must unsubscribe on shutdown, otherwise httpServer.close() waits for it. */
import { log } from '../../infra/log';
import type { Request, Response } from 'express';
import { releaseOnClose } from '../../http/releaseOnClose';
import { registerSse } from '../../http/sseRegistry';
import { SSE_ACCESS_ENDED, watchViaAccess } from './accessWatch';
import type { AccountEdge } from '../area';

export interface Stream {
  send(data: object): void;
  end(): void;
  /** Runs along at the end, even if the client or the watch triggers it. */
  atEnd(f: () => void): void;
  readonly closed: boolean;
  /** Like send(), but throws StreamClosed when the stream is closed: the work behind it aborts. */
  sendOrAbort(data: object): void;
}

/** The client is gone. An abort, not an error: whoever catches it reports nothing. */
export class StreamClosed extends Error {
  constructor() {
    super('stream closed');
    this.name = 'StreamClosed';
  }
}

export interface StreamOptions {
  /** Not the same message twice in a row. */
  onlyChanges?: boolean;
  /** Close on backpressure: a hanging client would let Node buffer without limit. */
  backpressure?: string;
  heartbeat?: boolean;
}

export function openStream(d: AccountEdge, req: Request, res: Response, o: StreamOptions = {}): Stream {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-store, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  const deregister = [registerSse(res)];
  let closed = false,
    lastUsed = '';
  const end = () => {
    if (closed) return;
    closed = true;
    for (const f of deregister) f();
    if (!res.writableEnded) res.end();
  };
  deregister.push(
    watchViaAccess(d, req, () => {
      res.write(SSE_ACCESS_ENDED);
      end();
    }),
  );
  if (o.heartbeat !== false) {
    const clock = setInterval(() => res.write(': keep-alive\n\n'), 20_000);
    deregister.push(() => clearInterval(clock));
  }
  const send = (data: object) => {
    if (closed || res.destroyed) return;
    const json = JSON.stringify(data);
    if (o.onlyChanges && json === lastUsed) return;
    lastUsed = json;
    if (!res.write(`data: ${json}\n\n`) && o.backpressure) {
      log.warn(`[stream] backpressure (${o.backpressure}) — closing the connection`);
      end();
    }
  };
  // On the response: a POST request closes once its body is read, long before its stream ends.
  releaseOnClose(res, end);
  return {
    send,
    end,
    atEnd: f => {
      if (closed) f();
      else deregister.push(f);
    },
    get closed() {
      return closed;
    },
    sendOrAbort: data => {
      if (closed) throw new StreamClosed();
      send(data);
    },
  };
}
