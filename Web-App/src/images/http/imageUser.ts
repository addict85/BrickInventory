import type { Request, Response } from 'express';
import { userId } from '../../http/userId';

/** Whose images: a share's guest (src/shares/http) comes with the owner already found, everyone else from the
 * guard in front. Checking the token again here would spend the request proof's nonce a second time. */
export function imageUser(req: Request, res: Response): number | null {
  return Number(res.locals.imageUser) || userId(req);
}

/** A guest's fetches count against the share (loginOrGuest), not against the owner's own quota. */
export function imageBudgetKey(res: Response, uid: number): string {
  return String(res.locals.imageBudgetKey ?? `konto:${uid}`);
}
