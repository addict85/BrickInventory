import type { DbInterface } from '../../../db/database';
import type { ImagesReadContract } from '../readContract';

export function cdnToImageMaster(db: DbInterface, l: ImagesReadContract, master: string) {
  return db.get<{ url: string }>(l.CDN_FOR_IMAGE_MASTER, [master]);
}
