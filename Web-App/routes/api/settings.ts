/** /api/v2/settings — one router, because the order before and after router.use(requireLogin)
 * is decided here in one place; settingsGlobal.ts hangs behind it. */
import { bearerToken, guardFor } from '../../src/account/http/inbox';
import { buildSettingsGlobalRouter } from './settingsGlobal';
import { requestUserId, perSession } from '../../src/account/http/login';
import { requireStepUp } from '../../src/account/http/stepUp';
import { tlsInfo } from '../../src/infra/tlsRoot';
import { contractRouter, type ContractRequest, type Reply, type OpenRequest } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';
import { failDomain } from '../../src/infra/errorTexts';
import { ownAccess } from '../../src/account';
import { DEFAULT_CURRENCY } from '../../src/contract/currencies';

/** Listed explicitly: the app only gets what it reads, no global or administrator fields. */
const APP_FIELDS = ['currency', 'price_condition', 'user_default_condition'] as const;
const APP_DEFAULTS: Record<(typeof APP_FIELDS)[number], string> = {
  currency: DEFAULT_CURRENCY,
  price_condition: 'N',
  user_default_condition: '',
};

type Deps = Pick<
  Services,
  'settings' | 'mail' | 'household' | 'account' | 'profile' | 'management' | 'config' | 'clock'
>;

export function buildSettingsRouter(d: Deps) {
  const { requireToken, requireLoginOrToken } = guardFor(d.account);
  const router = contractRouter('/api/v2');

  const requireLogin = requireLoginOrToken;
  router.endpoint('GET /api/v2/settings/theme', (req, res) => getSettingsTheme(d, req, res));
  router.endpoint('GET /api/v2/settings/tokens', requireToken, req => getSettingsTokens(d, req));
  router.endpoint('DELETE /api/v2/settings/tokens/:tokenId', requireToken, req => deleteSettingsTokens(d, req));

  browserSessionRoutes(router, d.account, requireToken);
  router.endpoint('POST /api/v2/settings/sessions/end-others', requireToken, req =>
    postSettingsSessionsEndOthers(d, req),
  );

  router.endpoint('GET /api/v2/settings', requireToken, req => getSettings(d, req));
  router.endpoint('PUT /api/v2/settings', requireToken, req => putSettings(d, req));
  router.endpoint('GET /api/v2/settings/default-condition', requireToken, () => getSettingsDefaultCondition(d));
  router.endpoint('GET /api/v2/settings/user/default-condition', requireToken, req =>
    getSettingsUserDefaultCondition(d, req),
  );
  router.endpoint('POST /api/v2/settings/user/default-condition', requireToken, req =>
    postSettingsUserDefaultCondition(d, req),
  );
  router.endpoint('GET /api/v2/settings/household', requireToken, req => getSettingsHousehold(d, req));
  router.endpoint('POST /api/v2/settings/household/invite', requireToken, req => postSettingsHouseholdInvite(d, req));
  router.endpoint('POST /api/v2/settings/household/redeem/check', requireToken, req =>
    postSettingsHouseholdRedeemCheck(d, req),
  );
  router.endpoint('POST /api/v2/settings/household/redeem', requireToken, (req, res) =>
    postSettingsHouseholdRedeem(d, req, res),
  );
  router.endpoint('POST /api/v2/settings/household/unlink', requireToken, req => postSettingsHouseholdUnlink(d, req));
  router.endpoint('POST /api/v2/settings/household/former/dismiss', requireToken, req =>
    postSettingsHouseholdFormerDismiss(d, req),
  );

  router.use('/settings', requireLogin);
  router.endpoint('GET /api/v2/settings/tls', requireToken, () => getSettingsTls(d));
  router.endpoint('POST /api/v2/settings/user/theme', requireToken, req => postSettingsUserTheme(d, req));

  router.attachOne(buildSettingsGlobalRouter(d));
  return router;
}

// Before router.use(requireLogin): login and start screen need the
// theme, and it reveals nothing about accounts.
async function getSettingsTheme(
  d: Deps,
  req: OpenRequest<'GET /api/v2/settings/theme'>,
  res: Reply<'GET /api/v2/settings/theme'>,
) {
  const uid = await requestUserId(d.account, req);
  res.set('Cache-Control', 'no-cache');
  res.set('Vary', 'Cookie, Authorization');
  return await d.settings.themeFor(uid);
}

// Before router.use(requireLogin): the app manages its accesses with a token, not with a session.
async function getSettingsTokens(d: Deps, req: ContractRequest<'GET /api/v2/settings/tokens'>) {
  const own = bearerToken(req);
  // LEAST over both deadlines: the user cares about the day on which this
  // device gets locked out.
  const tokens = await d.account.sessions.accessesList(req.apiUser.user_id);
  return {
    tokens: tokens.map(t => ({
      token_prefix: t.token.substring(0, 8),
      token_id: t.token.substring(0, 16),
      label: t.label,
      created_at: t.created_at,
      last_used: t.last_used,
      expires_at: t.expires_at,
      hard_expires_at: t.hard_expires_at,
      never_expires: !t.expires_at,
      scope: t.scope,
      ip_range: t.ip_range,
      rotated_at: t.rotated_at,
      request_bound: t.request_bound,
      current: ownAccess(own, t.token),
    })),
  };
}

/** The row is gone immediately, but the token cache still applies briefly.
 * `ownDevice` tells the service whether the caller ends its own access. */
async function deleteSettingsTokens(d: Deps, req: ContractRequest<'DELETE /api/v2/settings/tokens/:tokenId'>) {
  const uid = req.apiUser.user_id;
  const ownDevice = ownAccess(bearerToken(req), req.pathArgs.tokenId);
  return { deleted: await d.account.sessions.endAccess(uid, req.pathArgs.tokenId, ownDevice) };
}

// `accesses` includes the app accesses, so one request ends everything else.
async function postSettingsSessionsEndOthers(
  d: Deps,
  req: ContractRequest<'POST /api/v2/settings/sessions/end-others'>,
) {
  const uid = req.apiUser.user_id;
  const { sessions, accesses, version } = await d.account.sessions.endOther(uid, {
    session: req.sessionID,
    token: bearerToken(req),
    accesses: !!req.input.accesses,
  });
  // Only a real session remembers the version; otherwise the app would get one.
  if (perSession(req)) req.session.sessionVersion = version;
  if (sessions || accesses) d.account.hintInBackground(uid, 'accesses_ended');
  return { deleted: sessions, accesses };
}

async function getSettings(d: Deps, req: ContractRequest<'GET /api/v2/settings'>) {
  const uid = req.apiUser.user_id;
  const all = await d.settings.readSettings(uid, false);
  const saved = Object.fromEntries(APP_FIELDS.map(field => [field, String(all[field] ?? APP_DEFAULTS[field])]));
  return {
    settings: {
      ...(saved as Record<(typeof APP_FIELDS)[number], string>),
      // Global only: every price reader takes the installation's value, so no account row may show here.
      price_cache_ttl: String(await d.settings.globalSetting('price_cache_ttl')),
      default_price_condition: await d.settings.globalDefaultCondition(),
      // The rule stands once, in src/settings/settings.ts.
      effective_condition: await d.settings.userDefaultCondition(uid),
      // The account's effective theme, not the administrator's default.
      app_theme: (await d.settings.themeFor(uid)).theme,
      remove_empty_vouchers: all.remove_empty_vouchers === '1',
    },
  };
}

async function putSettings(d: Deps, req: ContractRequest<'PUT /api/v2/settings'>) {
  const uid = req.apiUser.user_id;
  // The account's own values, for web and app alike; server-wide values go through POST /settings (admin).
  // Other keys are ignored, not refused: older apps still send price_cache_ttl and price_condition.
  const allowed = ['currency', 'language', 'remove_empty_vouchers'];
  let updated = 0;
  for (const key of allowed) {
    if (req.input[key] !== undefined) {
      // Central place: a REAL currency change triggers the price job.
      await d.settings.setUserSetting(uid, key, req.input[key]);
      updated++;
    }
  }
  return { updated };
}

// The GLOBAL default; the effective one is returned by GET /settings (effective_condition).
async function getSettingsDefaultCondition(d: Deps) {
  return { condition: await d.settings.globalDefaultCondition() };
}

// The effective value, for webapp and app from one route.
async function getSettingsUserDefaultCondition(
  d: Deps,
  req: ContractRequest<'GET /api/v2/settings/user/default-condition'>,
) {
  return { condition: await d.settings.userDefaultCondition(req.apiUser.user_id) };
}

async function postSettingsUserDefaultCondition(
  d: Deps,
  req: ContractRequest<'POST /api/v2/settings/user/default-condition'>,
) {
  const condition = req.input.condition ?? '';
  if (condition === '') {
    await d.settings.deleteUserSetting(req.apiUser.user_id, 'user_default_condition');
  } else {
    // setUserSetting(): EXACTLY ONE write path for user settings.
    await d.settings.setUserSetting(req.apiUser.user_id, 'user_default_condition', condition);
  }
  return { condition: condition || null };
}

// ── Household: linking accounts (rules in src/household/household.ts) ───────────
async function getSettingsHousehold(d: Deps, req: ContractRequest<'GET /api/v2/settings/household'>) {
  return await d.household.householdStatus(req.apiUser.user_id);
}

async function postSettingsHouseholdInvite(d: Deps, req: ContractRequest<'POST /api/v2/settings/household/invite'>) {
  return await d.household.createInvitation(req.apiUser.user_id);
}

async function postSettingsHouseholdRedeemCheck(
  d: Deps,
  req: ContractRequest<'POST /api/v2/settings/household/redeem/check'>,
) {
  const tooOften = await d.account.accountThrottled('household-check', req.apiUser.user_id, 30, 60 * 60 * 1000);
  if (tooOften) failDomain('too_many', 'too_many_requests', { minutes: tooOften.waitMin });
  return await d.household.checkInvitation(req.apiUser.user_id, req.input.code);
}

// The main account then writes this account's inventory for good: the invitation code is the
// consent of the other side, a fresh proof (not only the session or token) that of this one.
async function postSettingsHouseholdRedeem(
  d: Deps,
  req: ContractRequest<'POST /api/v2/settings/household/redeem'>,
  res: Reply<'POST /api/v2/settings/household/redeem'>,
) {
  const uid = req.apiUser.user_id;
  await requireStepUp(d.account, req, res);
  return await d.account.joinHousehold(uid, req.input.code);
}

async function postSettingsHouseholdUnlink(d: Deps, req: ContractRequest<'POST /api/v2/settings/household/unlink'>) {
  return await d.household.unlinkAccounts(req.apiUser.user_id, req.input.sub_user_id, req.input.main_user_id);
}

async function postSettingsHouseholdFormerDismiss(
  d: Deps,
  req: ContractRequest<'POST /api/v2/settings/household/former/dismiss'>,
) {
  return await d.household.discardSeparated(req.apiUser.user_id, req.input.sub_user_id);
}

/** For manual comparison; the same value is `fp` in the app's QR code. */
async function getSettingsTls(d: Deps) {
  return await tlsInfo(d.config);
}

// Empty means "the administrator's default".
async function postSettingsUserTheme(d: Deps, req: ContractRequest<'POST /api/v2/settings/user/theme'>) {
  const uid = req.apiUser.user_id;
  await d.settings.setOwnTheme(uid, req.input.theme);
  return await d.settings.themeFor(uid);
}

/** Browser sessions beside the app accesses: a lost laptop is signed out on its own, like a phone. */
function browserSessionRoutes(
  router: ReturnType<typeof contractRouter>,
  account: Services['account'],
  requireToken: ReturnType<typeof guardFor>['requireToken'],
) {
  router.endpoint('GET /api/v2/settings/sessions', requireToken, async req => {
    const own = perSession(req) ? req.sessionID : null;
    return { sessions: await account.sessions.browserSessions(req.apiUser.user_id, own) };
  });

  /** Only a foreign session: the own one ends with "Abmelden". Login is enough, as for an app access. */
  router.endpoint('DELETE /api/v2/settings/sessions/:sessionId', requireToken, async req => {
    const own = perSession(req) ? req.sessionID : null;
    const r = await account.sessions.endBrowserSession(req.apiUser.user_id, req.pathArgs.sessionId, own);
    if (r.version !== null && perSession(req)) req.session.sessionVersion = r.version;
    return { deleted: r.deleted };
  });
}
