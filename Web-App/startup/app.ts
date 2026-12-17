/** The Express app: middleware, session, files and routers in their order.
 * server.ts only starts; tests build the same app (test/helpers/server.js). */
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import express from 'express';
import session from 'express-session';
import compression from 'compression';
import { precompressed } from '../src/http/precompressed';
import connectPgSimple from 'connect-pg-simple';
import type { Pool } from 'pg';
import { cookieSafe, type AppConfig } from '../src/infra/config';
import type { Clock } from '../src/infra/clock';
import { log, requestContext, requestId } from '../src/infra/log';
import { errorResponse, unknownApiPath } from '../src/http/httpResponse';
import { sessionCookieName, sessionCookieOptions } from '../src/http/sessionCookie';
import {
  touchMs,
  touchThrottle,
  hashSessionIds,
  sessionDeadlines,
  sessionIdleMs,
  sessionIdleSec,
  sessionMaxDuration,
  legacySessionNames,
} from '../src/account';
import { startPageStyleHash, type ProfileServices } from '../src/profile';
import { checkSessionVersion } from '../src/account/http/sessionCheck';
import { deviceCookieWriter } from '../src/account/http/deviceCookie';
import type { AccountEdge } from '../src/account';
import { rememberRequest } from '../src/http/rememberAccount';
import { proxyTrust } from '../src/infra/proxyTrust';
import { proxyHint } from '../src/http/proxyHint';
import { onlyOwnOrigin, onlyOwnHost } from '../src/http/origin';
import { API_VERSION, API_MIN_APP, checkAppVersion } from '../src/http/apiVersion';
import { PUBLIC_DIR } from '../src/infra/appPaths';
import { sendStartPage } from '../src/profile/http/startPage';
import { registerImgProxy } from '../routes/imgProxy';
import { guardFor } from '../src/account/http/inbox';
import { readBody } from '../src/account/http/requestLimits';
import { stepProtectionAtInbox } from '../src/account/http/stepGuard';
import { apiThrottle } from '../src/http/apiThrottle';
import { httpMetrics, metricsEndpoint } from '../src/http/metrics';
import { bodyDigestTap } from '../src/http/bodyDigest';
import { idempotency } from '../src/idempotency/http/middleware';
import { buildDataFilesRouter } from '../routes/dataFiles';
import { buildApiRouter } from '../routes/api/index';
import { buildAuthRouter } from '../routes/auth';
import { buildCertificateRouter } from '../routes/certificate';
import { buildCspReportRouter } from '../src/http/cspReport';
import { buildWellKnownRouter } from '../routes/wellKnown';
import { buildHealthRouter } from '../routes/health';
import { buildPagesRouter } from '../routes/pages';
import { checkContract } from '../src/http/contractRouter';
import type { Services } from './wiring';

export interface AppIngredients {
  /** For the session store (user_sessions): the system role's pool; the runtime role does not read it. */
  pool: Pool;
  config: AppConfig;
  /** Checked in server.ts: a placeholder ends the startup there. */
  sessionSecret: string;
  /** The routes get their services from here (startup/wiring.ts, buildServices). */
  services: Services;
  /** Sets req.session; without a value express-session via user_sessions. A test provides
   * its session here; the checks after it (version, maximum duration) stay the real ones. */
  sessionStorage?: RequestHandler;
}

/** The sections are in the order of the middleware. */
export function buildApp({ pool, config, sessionSecret, services, sessionStorage }: AppIngredients): express.Express {
  const app = express();
  // Only reveals what the server is built with — whoever searches should not get it for free.
  app.disable('x-powered-by');
  // Before the first app.use: an /API/… would otherwise hit the same route, but no contract entry.
  app.set('case sensitive routing', true);
  baselineProtection(app, config, services.clock);
  sessionRow(app, sessionStorage ?? sessionInPostgres(pool, sessionSecret, config, services.clock), services, config);
  filesAndImages(app, services, config);
  apiRoutes(app, services, config);
  fallbacks(app, services.profile, config);
  return app;
}

function baselineProtection(app: express.Express, k: AppConfig, clock: Clock): void {
  // Before anything can read the body: the request proof names its digest (src/http/bodyDigest.ts).
  app.use(bodyDigestTap);
  // First of all: every response, even a 421 of the host filter, carries the identifier and is counted.
  // The proxy's identifier only if it passes src/infra/log.ts.
  app.use((req, res, next) => {
    const rid = requestId(req.headers['x-request-id']);
    res.setHeader('X-Request-Id', rid);
    requestContext.run({ rid }, () => next());
  });
  app.use(httpMetrics);
  // Before the host filter: a scraper asks by container name, which is no public host.
  app.use(metricsEndpoint(k.metricsToken));
  // Gzip/Brotli for everything from 1 KB; index.html shrinks by about 80 %.
  app.use(
    compression({
      level: 6,
      threshold: 1024,
      filter: (req, res) => {
        // Do NOT compress SSE streams — they must go out immediately. includes() instead of
        // equality, because OkHttp sends `text/event-stream, */*`.
        if (String(req.headers.accept || '').includes('text/event-stream')) return false;
        if (String(res.getHeader('Content-Type') || '').includes('text/event-stream')) return false;
        return compression.filter(req, res);
      },
    }),
  );

  // Hand-rolled instead of helmet: no additional dependency, and the CSP has to
  // be tailored to the app anyway.
  app.use(securityHeaders(k.hstsMaxAge, k.hstsIncludeSubdomains, k.production));

  // The request's account for counters deep down (src/externalSources/apiQuota.ts).
  app.use(rememberRequest);

  // Otherwise Express never believes X-Forwarded-Proto and sets no secure cookie (src/infra/proxyTrust.ts).
  if (k.operation) {
    app.set('trust proxy', proxyTrust(k.trustProxy, k.proxyNetworkConfirmed));
  }
  // Outside production too: it reports a discarded X-Forwarded-For.
  app.locals.proxyHint = proxyHint(k.trustProxy, log.warn, clock.now, k.proxyNetworkConfirmed);
  app.use(app.locals.proxyHint);

  // `//api/…` would otherwise fall through to the SPA catch-all and get index.html with 200.
  app.use((req, _res, next) => {
    if (req.url.startsWith('//') || req.url.includes('//', 1)) {
      const [pathSegment, ...rest] = req.url.split('?');
      const pathPart = pathSegment ?? '';
      const cleaned = pathPart.replace(/\/{2,}/g, '/');
      if (cleaned !== pathPart) req.url = cleaned + (rest.length ? '?' + rest.join('?') : '');
    }
    next();
  });

  app.use(onlyOwnHost(k));
  // Before the origin check: browsers send CSP reports without a reliable origin.
  app.use(buildCspReportRouter(clock));
  app.use(onlyOwnOrigin(k));
  // no-store as the default: responses carry accounts, vouchers and tokens. Whatever is deliberately
  // cached (img-proxy, theme) sets its own header and overwrites it.
  app.use(
    '/api',
    (_req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Api-Version', String(API_VERSION));
      res.setHeader('X-Api-Min-App', String(API_MIN_APP));
      next();
    },
    checkAppVersion,
  );
}

const securityHeaders =
  (hstsMaxAge: number, subdomains: boolean, production: boolean) =>
  (req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    // Camera only for the own origin: the barcode scan in the add-set dialog; no embedded page gets it.
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()');
    // No foreign window keeps a handle on the app, no foreign page embeds its responses.
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

    // HSTS only over TLS. req.secure, because Express only accepts X-Forwarded-Proto from a
    // trusted proxy; any client can send the raw header.
    const viaTls = req.secure;
    if (viaTls && hstsMaxAge !== 0) {
      res.setHeader('Strict-Transport-Security', `max-age=${hstsMaxAge}${subdomains ? '; includeSubDomains' : ''}`);
    }

    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        // Without 'unsafe-inline': all handlers run via js/generic/actions.js.
        "script-src 'self'",
        // Styles are set by js/core/styles.js via CSSOM; inline only the start skeleton, by hash.
        `style-src 'self'${startPageStyleHash(production) ? ' ' + startPageStyleHash(production) : ''}`,
        "font-src 'self'",
        // Without https:: foreign images go through the image proxy, and an injected
        // <img src="https://foreign/?data"> would otherwise be a channel to the outside.
        "img-src 'self' data: blob:",
        "connect-src 'self'",
        "worker-src 'self' blob:", // PDF.js worker (local /vendor/pdfjs, possibly blob:)
        "frame-ancestors 'self'", // the own PDF viewer embeds same-origin PDFs via <iframe>
        // default-src does not cover these three: form to the outside, <base> for
        // redirecting, <object>/<embed> for plugins.
        "form-action 'self'",
        "base-uri 'none'",
        "object-src 'none'",
        // Markup only via setHtml() (policy app); `default` only lets the own script addresses through.
        "require-trusted-types-for 'script'",
        'trusted-types app default',
        'report-uri /csp-report',
        'report-to csp',
      ].join('; '),
    );
    res.setHeader('Reporting-Endpoints', 'csp="/csp-report"');
    next();
  };

export function sessionInPostgres(pool: Pool, secret: string, k: AppConfig, clock: Clock): RequestHandler {
  // In PostgreSQL, so that sessions survive a restart; the schema creates the table.
  const PgSession = connectPgSimple(session);
  const sessionStorage = new PgSession({
    pool,
    tableName: 'user_sessions',
    createTableIfMissing: false,
    pruneSessionInterval: 60 * 15,
    // The row's expiry is the idle limit: pruning a row nobody touched for that long ends the session.
    ttl: sessionIdleSec(k),
    errorLog: err => {
      if (!err.message?.includes('timeout') && !err.message?.includes('terminated')) {
        log.error('[session-store]', err.message);
      }
    },
  });

  // Each request would otherwise rewrite its session row only to push the idle deadline; one write
  // per interval keeps the deadline close enough at a fraction of the load (src/account/session/sessionTouch.ts).
  touchThrottle(sessionStorage, touchMs(sessionIdleMs(k)), clock);
  // Outermost, so that the throttle's memory also only keys by the hash.
  hashSessionIds(sessionStorage);

  return session({
    store: sessionStorage,
    secret: secret,
    resave: false,
    saveUninitialized: false,
    name: sessionCookieName(k),
    // Outside operation still Secure whenever the request came over https (req.secure, trust proxy).
    // Only here: clearCookie() needs the boolean of sessionCookieOptions().
    cookie: { ...sessionCookieOptions(k), secure: cookieSafe(k) ? true : 'auto' },
  });
}

function sessionRow(app: express.Express, store: RequestHandler, d: AccountEdge, k: AppConfig): void {
  app.use(deviceCookieWriter(k));
  app.use(store);
  // compat: session-legacy-names
  app.use(legacySessionNames());
  app.use(checkSessionVersion(d));
  app.use(sessionMaxDuration(sessionDeadlines(k), d.account.clock));
}

function filesAndImages(app: express.Express, d: Services, config: AppConfig): void {
  app.use(buildDataFilesRouter(d));
  app.use(buildCertificateRouter(config));
  app.use(buildWellKnownRouter(config));
  registerImgProxy(app, d);

  app.use(buildPagesRouter(d));
  app.use(precompressed(PUBLIC_DIR, '7d'));
  app.use(
    express.static(PUBLIC_DIR, {
      // `/` goes through the renderer (src/profile/indexHtml.ts), not as a file.
      index: false,
      // Cache stamped assets (?v=) for a long time; index.html no-cache, so that deploys apply immediately.
      maxAge: '7d',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );
}

/** The API routers and their addresses in one table: test benches mount the same entries. */
export const ROUTERS = {
  health: { mount: '/api/v2', build: buildHealthRouter },
  api: { mount: '/api/v2', build: buildApiRouter },
  auth: { mount: '/api/v2/auth', build: buildAuthRouter },
} as const;

function apiRoutes(app: express.Express, d: Services, k: AppConfig): void {
  const check = checkContract(k);
  if (check) app.use('/api/v2', check);
  // Express would find `/vouchers/1/plaintext/` under `/vouchers/:id/plaintext`; everything before it (throttle,
  // step guard, Caddy) sees a different path. With `/` at the end the contract only knows `/api/v2/`.
  app.use('/api', (req, res, next) =>
    req.path !== '/v2/' && req.path.length > 1 && req.path.endsWith('/') ? unknownApiPath(req, res) : next(),
  );
  // Before the entrance: asked before schema, migrations and /api/v2 routers are in place.
  app.use(ROUTERS.health.mount, ROUTERS.health.build(d));
  apiInbox(app, d);
  app.use(ROUTERS.api.mount, ROUTERS.api.build(d));
  app.use(ROUTERS.auth.mount, ROUTERS.auth.build(d));
}

/** The entrance in front of all /api/v2 routers. */
function apiInbox(app: express.Express, d: Services): void {
  // ONE entrance: loginAtInbox requires a session or token for everything under
  // /api/v2 the contract does not open (`access` public or guest). The router's
  // guard per route stays as a second line.
  app.use('/api/v2', guardFor(d).loginAtInbox);
  // Then the budget per account, BEFORE the body: a rejected request should
  // no longer read its body (src/http/apiThrottle.ts).
  app.use('/api/v2', apiThrottle(d.throttle, d.clock));
  // Sensitive steps of an app token only after the device lock (src/account/http/stepGuard.ts).
  app.use('/api/v2', stepProtectionAtInbox(d));
  // Read bodies only after login: unauthenticated there are only 16 KB (readBody).
  app.use('/api/v2', readBody);
  app.use('/api/v2', idempotency(d.idempotency));
}

function fallbacks(app: express.Express, profile: ProfileServices, k: AppConfig): void {
  // BEFORE the SPA catch-all: otherwise a typo in the API path would get the
  // index.html with 200. Regardless of case; the routes before it pay attention to that.
  app.use((req, res, next) => (/^\/api(\/|$)/i.test(req.path) ? unknownApiPath(req, res) : next()));

  // A file the static handler did not find is missing, not a page: index.html with 200 would be read as
  // the manifest, an image or a script the browser asked for.
  app.use((req, res, next) =>
    /\.[a-z0-9]{1,12}$/i.test(req.path) ? res.status(404).type('text/plain').send('Not found') : next(),
  );

  // '{*splat}' instead of '/*splat': Express 5 requires a name, and the
  // obvious form would not match the start page `/`.
  app.get('/{*splat}', async (req, res) => {
    res.set('Cache-Control', 'no-cache');
    await sendStartPage(profile, res, req.session?.userId);
  });

  // The one error path of all routers: an error skips everything without an error parameter
  // up to here; the routers themselves do not attach their own.
  app.use(errorResponse(k));
}
