/** The guest's page (dist/public/share.html, built from views/share.html), with the same asset stamps as the start page. */
import fs from 'node:fs';
import path from 'node:path';
import type { Response } from 'express';
import { WEB_DIR } from '../../infra/appPaths';
import { stampAssetsCached } from '../../infra/assetStamp';

const PAGE = path.join(WEB_DIR, 'share.html');

/** @param serviceWorker switched off, the page removes an installed worker instead (offline-start.js) */
export async function sharePageHtml(serviceWorker: boolean): Promise<string> {
  const html = stampAssetsCached(await fs.promises.readFile(PAGE, 'utf8'), WEB_DIR);
  return serviceWorker ? html : html.replace(/<html\b/i, '<html data-sw="off"');
}

export async function sendSharePage(res: Pick<Response, 'type' | 'send'>, serviceWorker: boolean): Promise<void> {
  res.type('html').send(await sharePageHtml(serviceWorker));
}
