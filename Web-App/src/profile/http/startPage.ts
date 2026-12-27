import type { Request, Response } from 'express';
import { responseLanguage } from '../../infra/errorTexts';
import { reportError } from '../../infra/error';
import { WEB_DIR } from '../../infra/appPaths';
import type { ProfileServices } from '../area';

/** Renderer instead of sendFile, or the assets would go out without a stamp. If
 * rendering fails, the file goes out unchanged; js/theme-boot.js takes over. */
export async function sendStartPage(
  profile: ProfileServices,
  req: Pick<Request, 'headers'>,
  res: Pick<Response, 'type' | 'sendFile' | 'getHeader' | 'set' | 'vary'>,
  userId?: number,
): Promise<void> {
  // The page names the assets by their content hash: it must be asked again, or a deploy stays unseen.
  if (!res.getHeader('Cache-Control')) res.set('Cache-Control', 'no-cache');
  res.vary('Accept-Language');
  await profile.startPageHtml(userId, responseLanguage(req)).then(
    html => {
      res.type('html').send(html);
    },
    (e: unknown) => {
      reportError('start-page:render', e);
      res.sendFile('index.html', { root: WEB_DIR });
    },
  );
}

/** Older mail links (?token=) still work, but into the fragment before the page loads: otherwise
 * referers from its files would carry the token into further log lines. Mail tokens are hex. */
const MAIL_PAGES = new Set(['/verify', '/reset-password']);
export function tokenToFragment(req: Request, res: Response): boolean {
  const token = req.query.token;
  const page = req.path.toLowerCase().replace(/\/$/, '');
  if (typeof token !== 'string' || !/^[0-9a-f]{1,128}$/i.test(token) || !MAIL_PAGES.has(page)) return false;
  res.redirect(303, `${page}#token=${token}`);
  return true;
}
