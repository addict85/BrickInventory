/** A guest gets only the images its share's responses named: each response is searched before it
 * leaves, so a new field in a guest projection is covered without a list of image columns. */
import { imageGrantKey } from '../images';
import type { SharesContext } from './context';
import type { Guest } from './guest';

/** Every string of the body the proxy would fetch, as grant keys; unique. */
function imageKeysIn(body: unknown): string[] {
  const keys = new Set<string>();
  const visit = (v: unknown): void => {
    if (typeof v === 'string') {
      if (v.startsWith('https://') || v.startsWith('/api/')) {
        const key = imageGrantKey(v);
        if (key) keys.add(key);
      }
    } else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') Object.values(v).forEach(visit);
  };
  visit(body);
  return [...keys];
}

export async function grantResponseImages(k: SharesContext, g: Pick<Guest, 'share'>, body: unknown): Promise<void> {
  const keys = imageKeysIn(body);
  if (keys.length) await k.guestRepository.grantImages(g.share, keys);
}

/** Whether the share's responses named this proxy address (`url` as the proxy gets it). */
export async function imageAllowedForGuest(k: SharesContext, g: Pick<Guest, 'share'>, url: string): Promise<boolean> {
  const key = imageGrantKey(url);
  return !!key && k.guestRepository.imageGranted(g.share, key);
}
