/** Images from the CDNs (Rebrickable, BrickLink, Brickset, LEGO): host list,
 * headers and connection pool in one place instead of per caller. */
import { openHttps, fetchHttps, type FetchStream, type FetchResponse } from '../src/infra/fetch';
import { ALLOWED_IMAGE_HOSTS } from '../src/infra/externalAddresses';

/** Only for the image CDNs, which answer an identifier of our own with 403; the API and the pages get
 * apiUserAgent(). The operator can name another one (IMG_USER_AGENT). */
export const CDN_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const IMAGE_ASSUMPTION = 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8';

/** Without a browser identifier and referer the Rebrickable CDN rejects image requests. */
export const IMAGE_HEADERS: Readonly<Record<string, string>> = {
  'User-Agent': CDN_USER_AGENT,
  Referer: 'https://rebrickable.com/',
  Accept: IMAGE_ASSUMPTION,
};
/** The second set without referer: the hotlink protection answers an unsuitable one with 404. */
export const IMAGE_HEADERS_WITHOUT_REFERER: Readonly<Record<string, string>> = {
  'User-Agent': CDN_USER_AGENT,
  Accept: IMAGE_ASSUMPTION,
};

export interface ImageFetch {
  maxBytes: number;
  timeoutMs?: number;
  headers?: Record<string, string>;
  hosts?: readonly string[];
  redirects?: number;
  /** The image proxy keeps connections open; single requests do not need that. */
  pool?: boolean;
  signal?: AbortSignal;
}

const options = (o: ImageFetch) => ({
  hosts: o.hosts ?? ALLOWED_IMAGE_HOSTS,
  maxBytes: o.maxBytes,
  timeoutMs: o.timeoutMs ?? 30_000,
  headers: o.headers ?? { ...IMAGE_HEADERS },
  ...(o.redirects !== undefined ? { redirects: o.redirects } : {}),
  ...(o.pool ? { keepAlive: true } : {}),
  ...(o.signal ? { signal: o.signal } : {}),
});

/** Header and limited stream: for the proxy and files. */
export function openImage(url: string, o: ImageFetch): Promise<FetchStream> {
  return openHttps(url, options(o));
}

/** The whole image in memory: for small set images. */
export function fetchImage(url: string, o: ImageFetch): Promise<FetchResponse> {
  return fetchHttps(url, options(o));
}
