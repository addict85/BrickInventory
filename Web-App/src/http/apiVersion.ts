import type { Request, Response, NextFunction } from 'express';
import { sendError } from './httpResponse';
import { API_MIN_APP } from '../contract/version';
export { API_VERSION, API_MIN_APP } from '../contract/version';

/** The API version the client says it speaks; null without the header (browser, scripts). */
export function appApiLevel(req: Pick<Request, 'get'>): number | null {
  const version = Number(req.get('X-App-Api'));
  return Number.isInteger(version) ? version : null;
}

/** Rejected before the app misreads responses. Without the header
 * (browsers, scripts) none of this applies. */
export function checkAppVersion(req: Request, res: Response, next: NextFunction): void {
  const raw = req.get('X-App-Api');
  const version = raw === undefined ? NaN : Number(raw);
  if (Number.isInteger(version) && version < API_MIN_APP) {
    sendError(req, res, 'upgrade_required', 'app_too_old', { min: API_MIN_APP });
    return;
  }
  next();
}
