/** The base URL warnings and helpers; the address itself is k.config.appBaseUrl. */
import { processWide } from './processWide';
import { log } from './log';

// Once per area: callers run in loops.
export function hintWithoutBaseUrl(area: string, sequence: string): void {
  const _reported = processWide('baseUrlReported', () => new Set<string>());
  if (_reported.has(area)) return;
  _reported.add(area);
  log.warn(`⚠️  [${area}] APP_BASE_URL is not set — ${sequence} See README.md.`);
}

/** For links in mails, never from headers: Host or X-Forwarded-Host could
 * be steered to a foreign site — even a "test server" is often on the net. */
export function mailBasisUrl(basis: string | null): string | null {
  if (!basis) hintWithoutBaseUrl('auth', 'links in mails are not sent.');
  return basis;
}

/** Does the app reach the server encrypted? Only then is there CA pinning. */
export function viaTls(basis: string | null): boolean {
  return /^https:\/\//i.test(basis ?? '');
}
