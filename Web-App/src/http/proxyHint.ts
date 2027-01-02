import express from 'express';
import type { Application, Request, Response, NextFunction } from 'express';
import { proxyTrust, withoutV4Shell, inDockerNetwork, isDockerGateway } from '../infra/proxyTrust';
import { log } from '../infra/log';

/** From here on "always the same client address" no longer counts as the coincidence of a
 * single user, but as a sign of a further proxy in front of the trusted one.
 * @internal only tests read it */
export const ONE_ADDRESS = { requests: 300, ms: 60 * 60_000 };

export type ProxyState =
  | { kind: 'gateway' | 'docker_network'; vars: { ip: string } }
  | { kind: 'single_address'; vars: { ip: string; minutes: number; count: number } };
/** The admin rarely reads the log; background jobs shows the hint of the hint giver,
 * which startup/app.ts stores in app.locals (GET /admin/jobs). */
export function proxyHintStatus(app: Application): ProxyState | null {
  return (app.locals.proxyHint as ReturnType<typeof proxyHint> | undefined)?.state() ?? null;
}

/** Clients come in via the gateway as well; that is why the guess is never
 * the gateway, but a fixed proxy address. */
export function proxyHint(
  trustProxy: string | undefined,
  warn: (text: string) => void = log.warn,
  clock: () => number = Date.now,
  networkConfirmed = false,
) {
  let trust: ReturnType<typeof proxyTrust>;
  try {
    trust = proxyTrust(trustProxy, networkConfirmed);
  } catch {
    trust = false;
  }
  // The same evaluation as in the server, so that hint and effect match.
  const checker = express();
  checker.set('trust proxy', trust);
  const trusted = checker.get('trust proxy fn') as (address: string, hop: number) => boolean;
  let warned = trust === false;
  let state: ProxyState | null = null;
  const oneAddress = onlyClientAddress(Array.isArray(trust), warn, clock, s => {
    state = s;
  });
  const mw = (req: Request, _res: Response, next: NextFunction) => {
    const fromValue = req.socket?.remoteAddress || '';
    if (req.headers['x-forwarded-for'] && trusted(fromValue, 0)) oneAddress(req.ip, fromValue);
    if (!warned && req.headers['x-forwarded-for'] && inDockerNetwork(fromValue) && !trusted(fromValue, 0)) {
      warned = true;
      const ip = withoutV4Shell(fromValue);
      const gateway = isDockerGateway(fromValue);
      state = { kind: gateway ? 'gateway' : 'docker_network', vars: { ip } };
      warn(
        gateway
          ? `⚠️ [security] X-Forwarded-For arrives via the Docker gateway ${ip} and is dropped. Clients reach the ` +
              'server through the gateway themselves; trusting it would mean believing their own address. Put the ' +
              'reverse proxy with a fixed address into the network brickinventory-net and enter exactly that address ' +
              'in TRUST_PROXY — see compose.yaml and README.md.'
          : `⚠️ [security] A reverse proxy reaches the server from the Docker network at ${ip}. Its X-Forwarded-For ` +
              'is dropped, and all clients share one address (login lock, throttles). If it is your own proxy, ' +
              `give it a fixed address and set TRUST_PROXY=${ip} — see README.md.`,
      );
    }
    next();
  };
  return Object.assign(mw, { state: () => state });
}

/** If a second proxy stands in front of the trusted one, its address always arrives; a report only
 * happens after many requests over a long time, so that a single user does not count. */
function onlyClientAddress(
  active: boolean,
  warn: (text: string) => void,
  clock: () => number,
  remember: (s: ProxyState) => void,
) {
  let finished = !active;
  let first: string | undefined;
  let since = 0;
  let count = 0;
  return (ip: string | undefined, fromValue: string) => {
    // Without an evaluated X-Forwarded-For (outside production) there is nothing to count.
    if (finished || !ip || ip === fromValue) return;
    if (first === undefined) {
      first = ip;
      since = clock();
    }
    if (ip !== first) {
      finished = true;
      return;
    }
    count++;
    const minutes = Math.floor((clock() - since) / 60_000);
    if (count < ONE_ADDRESS.requests || clock() - since < ONE_ADDRESS.ms) return;
    finished = true;
    remember({ kind: 'single_address', vars: { ip: withoutV4Shell(ip), minutes, count } });
    warn(
      `⚠️ [security] For ${minutes} minutes all ${count} requests via the proxy have come with the same ` +
        `client address ${withoutV4Shell(ip)}. If another proxy stands in front of yours, ` +
        "all clients share this address: a stranger's failed attempts lock everyone out, and registration and " +
        '"forgot password" are throttled for all together. Your reverse proxy must pass on the client address ' +
        'in X-Forwarded-For — see README.md, section “Reverse proxy”.',
    );
  };
}
