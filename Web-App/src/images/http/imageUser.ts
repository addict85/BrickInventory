import type { Request, Response } from 'express';
import { requestUserId } from '../../account/http/login';
import type { AccountServices } from '../../account';

/** Whose images: a share's guest (src/shares/http) comes with the owner already found. */
export async function imageUser(d: { account: AccountServices }, req: Request, res: Response): Promise<number | null> {
  return Number(res.locals.imageUser) || (await requestUserId(d.account, req));
}

/** A guest's fetches count against the share (loginOrGuest), not against the owner's own quota. */
export function imageBudgetKey(res: Response, uid: number): string {
  return String(res.locals.imageBudgetKey ?? `konto:${uid}`);
}
