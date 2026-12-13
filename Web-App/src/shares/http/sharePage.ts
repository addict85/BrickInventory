/** The guest's page (public/share.html), with the same asset stamps as the start page. */
import fs from 'node:fs';
import path from 'node:path';
import type { Response } from 'express';
import { PUBLIC_DIR } from '../../infra/appPaths';
import { stampAssetsCached } from '../../infra/assetStamp';

const PAGE = path.join(PUBLIC_DIR, 'share.html');

export async function sendSharePage(res: Pick<Response, 'type' | 'send'>): Promise<void> {
  const html = await fs.promises.readFile(PAGE, 'utf8');
  res.type('html').send(stampAssetsCached(html, PUBLIC_DIR));
}
