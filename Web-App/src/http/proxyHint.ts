import express from 'express';
import type { Application, Request, Response, NextFunction } from 'express';
import { proxyTrust, withoutV4Shell, inDockerNetwork, isDockerGateway } from '../infra/proxyTrust';
import { log } from '../infra/log';

/** From here on "always the same client address" no longer counts as the coincidence of a
 * single user, but as a sign of a further proxy in front of Caddy. */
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
      state = { kind: isDockerGateway(fromValue) ? 'gateway' : 'docker_network', vars: { ip } };
      warn(
        isDockerGateway(fromValue)
          ? `⚠️ [sicherheit] X-Forwarded-For kommt über das Docker-Gateway ${ip} und wird verworfen. Über das Gateway ` +
              'erreichen auch Clients selbst den Server; ihm zu vertrauen hiesse, ihnen ihre Adresse zu glauben. Den ' +
              'Reverse-Proxy mit fester Adresse ins Netz brickinventory-net stellen und genau diese in TRUST_PROXY ' +
              'eintragen — siehe compose.yaml und README.md.'
          : `⚠️ [sicherheit] Ein Reverse-Proxy erreicht den Server aus dem Docker-Netz unter ${ip}. Sein X-Forwarded-For ` +
              'wird verworfen, und alle Clients teilen sich eine Adresse (Anmeldesperre, Drosseln). Ist das der eigene ' +
              `Proxy, ihm eine feste Adresse geben und TRUST_PROXY=${ip} setzen — siehe README.md.`,
      );
    }
    next();
  };
  return Object.assign(mw, { state: () => state });
}

/** If a second proxy stands in front of Caddy, its address always arrives; a report only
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
      `⚠️ [sicherheit] Seit ${minutes} Minuten kommen alle ${count} Anfragen über den Proxy mit derselben ` +
        `Client-Adresse ${withoutV4Shell(ip)}. Steht vor Caddy ein weiterer Proxy (z. B. Nginx Proxy Manager), ` +
        'teilen sich alle Clients diese Adresse: Fehlversuche eines Fremden sperren alle aus, Registrierung und ' +
        '„Passwort vergessen“ sind für alle zusammen gedrosselt. Die Adresse dieses Proxys in VORGELAGERTER_PROXY ' +
        '(.env) eintragen — siehe README.md, Abschnitt „Proxy vor Caddy“.',
    );
  };
}
