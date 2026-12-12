import type { Request, Response } from 'express';
import { userIdTheRequest } from '../../account/http/login';
import type { AccountServices } from '../../account';

/** Whose images: a share's guest (src/shares/http) comes with the owner already found. */
export async function imageUser(d: { account: AccountServices }, req: Request, res: Response): Promise<number | null> {
  return Number(res.locals.imageUser) || (await userIdTheRequest(d.account, req));
}
