import type { Response } from 'express';

/** Gives back what a request holds (slot, booking, watch) when its response ends, however it ends. A client that left
 * during the awaits before has already fired 'close' and never fires it again: registering only the listener would
 * keep the slot taken until the restart. [free] must bear being called twice.
 * @returns false if the client is gone; the caller stops there, nobody reads an answer */
export function releaseOnClose(res: Pick<Response, 'destroyed' | 'once'>, free: () => void): boolean {
  if (res.destroyed) {
    free();
    return false;
  }
  res.once('finish', free); // an immediately following request would otherwise arrive before 'close'
  res.once('close', free);
  return true;
}
