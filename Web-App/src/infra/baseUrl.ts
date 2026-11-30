/** Read once instead of in three places with their own spelling. */
import { config } from './config';
import { processWide } from './processWide';
import { log } from './log';

export function baseUrl(): string | null {
  return config().appBaseUrl;
}

// Once per area: callers run in loops.
export function hintWithoutBaseUrl(area: string, sequence: string): void {
  const _reported = processWide('baseUrlReported', () => new Set<string>());
  if (_reported.has(area)) return;
  _reported.add(area);
  log.warn(`⚠️  [${area}] APP_BASE_URL is not set — ${sequence} See README.md.`);
}

/** For links in mails, never from headers: Host or X-Forwarded-Host could
 * be steered to a foreign site — even a "test server" is often on the net. */
export function mailBasisUrl(): string | null {
  const basis = baseUrl();
  if (!basis) hintWithoutBaseUrl('auth', 'Links in E-Mails werden nicht verschickt.');
  return basis;
}

/** Does the app reach the server encrypted? Only then is there CA pinning. */
export function viaTls(basis: string | null): boolean {
  return /^https:\/\//i.test(basis ?? '');
}
