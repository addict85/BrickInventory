/** The Express app in middleware order; tests build the same app (test/helpers/server.js). */
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import express from 'express';
import session from 'express-session';
import compression from 'compression';
import zlib from 'node:zlib';
import { staticAssets } from '../src/http/precompressed';
import { openPostLimit, staticRateLimit } from '../src/http/addressLimit';
import type { Pool } from 'pg';
import { cookieSafe, type AppConfig } from '../src/infra/config';
import type { Clock } from '../src/infra/clock';
import { log, requestContext, requestId } from '../src/infra/log';
import { errorResponse, sendError, unknownApiPath } from '../src/http/httpResponse';
import { sessionCookieName, sessionCookieOptions } from '../src/http/sessionCookie';
import {
  touchMs,
  touchThrottle,
  hashSessionIds,
  FunctionSessionStore,
  sessionDeadlines,
  sessionIdleMs,
  sessionIdleSec,
  sessionMaxDuration,
  legacySessionNames,
} from '../src/account';
import { startPageStyleHash, type ProfileServices } from '../src/profile';
import {
  checkSessionVersion,
  deviceCookieWriter,
  guardFor,
  isPublicRoute,
  readBody,
  stepProtectionAtEntry,
} from '../src/account/http';
import type { AccountEdge } from '../src/account';
import { rememberRequest } from '../src/http/rememberAccount';
import { proxyTrust } from '../src/infra/proxyTrust';
import { proxyHint } from '../src/http/proxyHint';
import { onlyOwnOrigin, onlyOwnHost } from '../src/http/origin';
import { API_VERSION, API_MIN_APP, checkAppVersion } from '../src/http/apiVersion';
import { WEB_DIR } from '../src/infra/appPaths';
import { sendStartPage } from '../src/profile/http';
import { registerImgProxy } from '../routes/imgProxy';
import { apiThrottle } from '../src/http/apiThrottle';
import { httpMetrics, metricsEndpoint } from '../src/http/metrics';
import { bodyDeadline } from '../src/http/bodyDeadline';
import { bodyDigestTap } from '../src/http/bodyDigest';
import { idempotency } from '../src/idempotency/http';
import { buildDataFilesRouter } from '../routes/dataFiles';
import { buildApiRouter } from '../routes/api/index';
import { buildAuthRouter } from '../routes/auth';
import { buildCertificateRouter } from '../routes/certificate';
import { buildCspReportRouter } from '../src/http/cspReport';
import { buildWellKnownRouter } from '../routes/wellKnown';
import { buildHealthRouter } from '../routes/health';
import { buildPagesRouter } from '../routes/pages';
import { checkContract } from '../src/http/contractRouter';
import { queryTally } from '../src/http/queryTally';
import type { Services } from './wiring';

export interface AppIngredients {
  /** For the session store (user_sessions): the system role's pool; the runtime role does not read it. */
  pool: Pool;
  config: AppConfig;
  sessionSecret: string;
  services: Services;
  /** A test provides its session here; the checks after it (version, maximum duration) stay real. */
  sessionStorage?: RequestHandler;
}

export function buildApp({ pool, config, sessionSecret, services, sessionStorage }: AppIngredients): express.Express {
  const app = express();
  app.disable('x-powered-by');
  // Express would tag every body, also no-store answers with tokens and vouchers; revalidating routes tag
  // their own (src/http/conditionalList.ts).
  app.set('etag', false);
  // Before the first app.use: an /API/… would otherwise hit the same route, but no contract entry.
  app.set('case sensitive routing', true);
  baselineProtection(app, config, services.clock);
  pageFiles(app);
  sessionRow(app, sessionStorage ?? sessionInPostgres(pool, sessionSecret, config, services.clock), services, config);
  filesAndImages(app, services, config);
  apiRoutes(app, services, config);
  fallbacks(app, services.profile, config);
  return app;
}

function baselineProtection(app: express.Express, config: AppConfig, clock: Clock): void {
  app.use(bodyDeadline);
  // Before anything can read the body: the request proof names its digest (src/http/bodyDigest.ts).
  app.use(bodyDigestTap);
  // First of all: every response, even a 421 of the host filter, carries the identifier and is counted.
  app.use((req, res, next) => {
    const rid = requestId(req.headers['x-request-id']);
    res.setHeader('X-Request-Id', rid);
    requestContext.run({ rid }, () => next());
  });
  app.use(httpMetrics);
  // Before the host filter: a scraper asks by container name, which is no public host.
  app.use(metricsEndpoint(config.metricsToken));
  app.use(
    compression({
      level: 6,
      // The library's quality 4 left the start page a few hundred bytes over the first round trip of a new
      // connection; 5 costs a fraction of a millisecond more per page.
      brotli: { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } },
      threshold: 1024,
      filter: (req, res) => {
        // SSE must go out immediately; includes(), because OkHttp sends `text/event-stream, */*`.
        if (String(req.headers.accept || '').includes('text/event-stream')) return false;
        if (String(res.getHeader('Content-Type') || '').includes('text/event-stream')) return false;
        // A reverse proxy that compresses itself says so and spares the server's event loop (README.md, “Reverse proxy”).
        if (req.headers['x-proxy-encodes'] === '1') return false;
        return compression.filter(req, res);
      },
    }),
  );

  // Hand-rolled instead of helmet: the CSP is tailored to the app anyway.
  app.use(securityHeaders(config.hstsMaxAge, config.hstsIncludeSubdomains, config.hstsPreload, config.production));

  app.use(rememberRequest);

  // Otherwise Express never believes X-Forwarded-Proto and sets no secure cookie (src/infra/proxyTrust.ts).
  if (config.operation) {
    app.set('trust proxy', proxyTrust(config.trustProxy, config.proxyNetworkConfirmed));
  }
  // Outside production too: it reports a discarded X-Forwarded-For.
  app.locals.proxyHint = proxyHint(config.trustProxy, log.warn, clock.now, config.proxyNetworkConfirmed);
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

  app.use(onlyOwnHost(config));
  // Before the origin check: browsers send CSP reports without a reliable origin.
  app.use(buildCspReportRouter(clock));
  app.use(onlyOwnOrigin(config));
  // no-store by default: responses carry accounts, vouchers and tokens. Pure reads of an account's data
  // overwrite it with `private, no-cache` and an ETag (src/http/cachePolicy.ts).
  app.use(
    '/api',
    (_req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Api-Version', String(API_VERSION));
      res.setHeader('X-Api-Min-App', String(API_MIN_APP));
      // The app trusts this only over a connection with the pinned key (NextLeafAnnouncement.kt).
      if (config.tlsNextSpki.length) res.setHeader('X-Tls-Next-Spki', config.tlsNextSpki.join(','));
      next();
    },
    checkAppVersion,
  );
  // Before the session row is read. Tests sign in hundreds of times from one address, hence only in operation.
  if (config.operation)
    app.use(
      '/api/v2',
      openPostLimit(isPublicRoute, (req, res) => sendError(req, res, 'too_many', 'too_many_requests', { minutes: 1 })),
    );
}

const securityHeaders =
  (hstsMaxAge: number, subdomains: boolean, preload: boolean, production: boolean) =>
  (req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    // Camera only for the own origin: the barcode scan in the add-set dialog; no embedded page gets it.
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

    // req.secure: Express trusts X-Forwarded-Proto only from a trusted proxy.
    if (req.secure && hstsMaxAge !== 0) {
      res.setHeader(
        'Strict-Transport-Security',
        `max-age=${hstsMaxAge}${subdomains ? '; includeSubDomains' : ''}${preload ? '; preload' : ''}`,
      );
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
        // No https:: foreign images go through the proxy; an injected <img> would be a channel out.
        // data: only for the SVG icons the stylesheets inline as masks; no code draws from blob:.
        "img-src 'self' data:",
        "connect-src 'self'",
        // PDF.js loads its worker as a file from /vendor/pdfjs (js/pdfjs-boot.js), never from blob:.
        "worker-src 'self'",
        "frame-ancestors 'self'", // the own PDF viewer embeds same-origin PDFs via <iframe>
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

/** @internal only tests read it */
export function sessionInPostgres(pool: Pool, secret: string, config: AppConfig, clock: Clock): RequestHandler {
  // The row's expiry is the idle limit: pruning an untouched row ends the session.
  const sessionStorage = new FunctionSessionStore(pool, sessionIdleSec(config), err => {
    if (!err.message?.includes('timeout') && !err.message?.includes('terminated')) {
      log.error('[session-store]', err.message);
    }
  });

  // One write per interval instead of per request keeps the idle deadline close enough.
  touchThrottle(sessionStorage, touchMs(sessionIdleMs(config)), clock);
  // Outermost, so that the throttle's memory also only keys by the hash.
  hashSessionIds(sessionStorage);

  return session({
    store: sessionStorage,
    secret: secret,
    resave: false,
    saveUninitialized: false,
    name: sessionCookieName(config),
    // 'auto' only here: clearCookie() needs the boolean of sessionCookieOptions().
    cookie: { ...sessionCookieOptions(config), secure: cookieSafe(config) ? true : 'auto' },
  });
}

function sessionRow(app: express.Express, store: RequestHandler, d: AccountEdge, config: AppConfig): void {
  app.use(deviceCookieWriter(config));
  app.use(store);
  // compat: session-legacy-names
  app.use(legacySessionNames());
  app.use(checkSessionVersion(d));
  app.use(sessionMaxDuration(sessionDeadlines(config), d.account.clock));
}

function filesAndImages(app: express.Express, d: Services, config: AppConfig): void {
  app.use(buildDataFilesRouter(d));
  app.use(buildCertificateRouter(config));
  app.use(buildWellKnownRouter(config));
  registerImgProxy(app, d);

  app.use(buildPagesRouter(d));
}

/** Styles, scripts and icons need no session: before its row is read, a page load asked the database for every one. */
function pageFiles(app: express.Express): void {
  const files = express.Router().use(staticRateLimit(), staticAssets(WEB_DIR, '7d'));
  // Images, uploads and the API are no files of the page: they keep their own limits and need the session.
  app.use((req, res, next) => (/^\/(api|data|images)(\/|$)/.test(req.path) ? next() : files(req, res, next)));
}

/** Test benches mount the same entries.
 * @internal only tests read it */
export const ROUTERS = {
  health: { mount: '/api/v2', build: buildHealthRouter },
  api: { mount: '/api/v2', build: buildApiRouter },
  auth: { mount: '/api/v2/auth', build: buildAuthRouter },
} as const;

function apiRoutes(app: express.Express, d: Services, config: AppConfig): void {
  const check = checkContract(config);
  if (check) app.use('/api/v2', check);
  const tally = queryTally(config);
  if (tally) app.use('/api/v2', tally);
  // Express would match `/vouchers/1/plaintext/` while throttle, step guard and the limit on open routes see another path.
  app.use('/api', (req, res, next) =>
    req.path !== '/v2/' && req.path.length > 1 && req.path.endsWith('/') ? unknownApiPath(req, res) : next(),
  );
  // Before the entrance: asked before schema, migrations and /api/v2 routers are in place.
  app.use(ROUTERS.health.mount, ROUTERS.health.build(d));
  apiEntry(app, d);
  app.use(ROUTERS.api.mount, ROUTERS.api.build(d));
  app.use(ROUTERS.auth.mount, ROUTERS.auth.build(d));
}

function apiEntry(app: express.Express, d: Services): void {
  // One entrance for everything the contract does not open; the guard per route is the second line.
  app.use('/api/v2', guardFor(d).loginAtEntry);
  // The budget before the body: a rejected request does not read it.
  app.use('/api/v2', apiThrottle(d.throttle, d.clock));
  app.use('/api/v2', stepProtectionAtEntry(d));
  // Read bodies only after login: unauthenticated there are only 16 KB (readBody).
  app.use('/api/v2', readBody);
  app.use('/api/v2', idempotency(d.idempotency));
}

function fallbacks(app: express.Express, profile: ProfileServices, config: AppConfig): void {
  // Before the SPA catch-all, any case: a typo in an API path must not get index.html with 200.
  app.use((req, res, next) => (/^\/api(\/|$)/i.test(req.path) ? unknownApiPath(req, res) : next()));

  // A missing file is not a page: index.html would be read as the manifest, image or script asked for.
  app.use((req, res, next) =>
    /\.[a-z0-9]{1,12}$/i.test(req.path) ? res.status(404).type('text/plain').send('Not found') : next(),
  );

  // Express 5 needs a name, and '/*splat' would not match `/`.
  app.get('/{*splat}', async (req, res) => {
    res.set('Cache-Control', 'no-cache');
    await sendStartPage(profile, req, res, req.session?.userId);
  });

  // Any other method outside the API. Express's own 404 waits for the rest of the body and then writes, also when the
  // body deadline has answered by then: an exception outside every route, which ends the process.
  app.use((_req, res) => res.status(404).type('text/plain').send('Not found'));

  // The one error path of all routers; they attach none of their own.
  app.use(errorResponse(config));
}
