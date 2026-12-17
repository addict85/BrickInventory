import type { Request, Response, NextFunction } from 'express';
import { asWebRequest, type AccountSource } from '../infra/accountContext';

/** Every request runs in its account's context: row security in the database and the per-account
 * counters read the account from there, so no repository can forget to pass it (src/infra/accountContext.ts). */
export function rememberRequest(req: Request, _res: Response, next: NextFunction): void {
  asWebRequest(req as AccountSource, next);
}
