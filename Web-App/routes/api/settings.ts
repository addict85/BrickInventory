/** /api/v2/settings — one router, because the order before and after router.use(requireLogin)
 * is decided here in one place; settingsGlobal.ts hangs behind it. */
import { bearerToken, guardFor } from './middleware';
import { buildSettingsGlobalRouter } from './settingsGlobal';
import { userIdTheRequest, perSession } from '../../src/account/http/login';
import { requireStepUp } from '../../src/account/http/stepUp';
import { tlsInfo } from '../../src/infra/tlsRoot';
import { contractRouter } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';
import { failDomain } from '../../src/infra/errorTexts';
import { ownAccess } from '../../src/account';
import { DEFAULT_CURRENCY } from '../../src/contract/currencies';

export function buildSettingsRouter(
  d: Pick<Services, 'settings' | 'mail' | 'household' | 'account' | 'profile' | 'management'>,
) {
  const { requireToken, requireLoginOrToken } = guardFor(d.account);
  const router = contractRouter('/api/v2');

  const requireLogin = requireLoginOrToken;

  // Before router.use(requireLogin): login and start screen need the
  // theme, and it reveals nothing about accounts.
  router.endpoint('GET /api/v2/settings/theme', async (req, res) => {
    const uid = await userIdTheRequest(d.account, req);
    res.set('Cache-Control', 'no-cache');
    res.set('Vary', 'Cookie, Authorization');
    return { ...(await d.settings.themeFor(uid)) };
  });

  // Before router.use(requireLogin): the app manages its accesses with a token, not with a session.
  router.endpoint('GET /api/v2/settings/tokens', requireToken, async req => {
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
        current: ownAccess(own, t.token),
      })),
    };
  });

  /** The row is gone immediately, but the token cache still applies briefly.
   * `ownDevice` tells the service whether the caller ends its own access. */
  router.endpoint('DELETE /api/v2/settings/tokens/:tokenId', requireToken, async req => {
    const uid = req.apiUser.user_id;
    const ownDevice = ownAccess(bearerToken(req), req.pathArgs.tokenId);
    return { deleted: await d.account.sessions.endAccess(uid, req.pathArgs.tokenId, ownDevice) };
  });

  browserSessionRoutes(router, d.account, requireToken);

  // `accesses` includes the app accesses, so one request ends everything else.
  router.endpoint('POST /api/v2/settings/sessions/end-others', requireToken, async req => {
    const uid = req.apiUser.user_id;
    const { sessions, accesses, version } = await d.account.sessions.endOther(uid, {
      session: req.sessionID,
      token: bearerToken(req),
      accesses: !!req.input.accesses,
    });
    // Only a real session remembers the version; otherwise the app would get one.
    if (perSession(req)) req.session.sitzungsVersion = version;
    if (sessions || accesses) d.account.hintInBackground(uid, 'accesses_ended');
    return { deleted: sessions, accesses };
  });

  /** Listed explicitly: the app only gets what it reads, no global or administrator fields. */
  const APP_FIELDS = [
    'currency',
    'price_condition',
    'price_cache_ttl',
    'default_price_condition',
    'user_default_condition',
  ] as const;

  const APP_DEFAULTS: Record<string, string> = {
    currency: DEFAULT_CURRENCY,
    price_condition: 'N',
    price_cache_ttl: '24',
    default_price_condition: 'N',
    user_default_condition: '',
  };

  router.endpoint('GET /api/v2/settings', requireToken, async req => {
    const uid = req.apiUser.user_id;
    // readSettings(): price_cache_ttl and default_price_condition are global.
    const all = await d.settings.readSettings(uid, false);
    const saved = Object.fromEntries(APP_FIELDS.map(field => [field, all[field] ?? APP_DEFAULTS[field] ?? '']));
    return {
      settings: {
        ...(saved as Record<(typeof APP_FIELDS)[number], string>),
        // The rule stands once, in src/settings/settings.ts.
        effective_condition: await d.settings.userDefaultCondition(uid),
        // The account's effective theme, not the administrator's default.
        app_theme: (await d.settings.themeFor(uid)).theme,
        remove_empty_vouchers: all.remove_empty_vouchers === '1',
      },
    };
  });

  router.endpoint('PUT /api/v2/settings', requireToken, async req => {
    const uid = req.apiUser.user_id;
    const allowed = ['currency', 'price_cache_ttl', 'remove_empty_vouchers'];
    let updated = 0;
    for (const key of allowed) {
      if (req.input[key] !== undefined) {
        // Central place: a REAL currency change triggers the price job.
        await d.settings.setUserSetting(uid, key, req.input[key]);
        updated++;
      }
    }
    return { updated };
  });

  // The GLOBAL default; the effective one is returned by GET /settings (effective_condition).
  router.endpoint('GET /api/v2/settings/default-condition', requireToken, async _req => {
    return { condition: await d.settings.globalDefaultCondition() };
  });

  // The effective value, for webapp and app from one route.
  router.endpoint('GET /api/v2/settings/user/default-condition', requireToken, async req => {
    return { condition: await d.settings.userDefaultCondition(req.apiUser.user_id) };
  });

  router.endpoint('POST /api/v2/settings/user/default-condition', requireToken, async req => {
    const condition = req.input.condition ?? '';
    if (condition === '') {
      await d.settings.deleteUserSetting(req.apiUser.user_id, 'user_default_condition');
    } else {
      // setUserSetting(): EXACTLY ONE write path for user settings.
      await d.settings.setUserSetting(req.apiUser.user_id, 'user_default_condition', condition);
    }
    return { condition: condition || null };
  });

  // ── Household: linking accounts (rules in src/household/household.ts) ───────────
  router.endpoint('GET /api/v2/settings/household', requireToken, async req => {
    return { ...(await d.household.householdStatus(req.apiUser.user_id)) };
  });

  router.endpoint('POST /api/v2/settings/household/invite', requireToken, async req => {
    return { ...(await d.household.createInvitation(req.apiUser.user_id)) };
  });

  router.endpoint('POST /api/v2/settings/household/redeem/check', requireToken, async req => {
    const tooOften = await d.account.accountThrottled('haushalt-pruefen', req.apiUser.user_id, 30, 60 * 60 * 1000);
    if (tooOften) failDomain('too_many', 'too_many_requests', { minutes: tooOften.waitMin });
    return { ...(await d.household.checkInvitation(req.apiUser.user_id, req.input.code)) };
  });

  // The main account then writes this account's inventory for good: the invitation code is the
  // consent of the other side, a fresh proof (not only the session or token) that of this one.
  router.endpoint('POST /api/v2/settings/household/redeem', requireToken, async (req, res) => {
    const uid = req.apiUser.user_id;
    await requireStepUp(d.account, req, res);
    return { ...(await d.account.joinHousehold(uid, req.input.code)) };
  });

  router.endpoint('POST /api/v2/settings/household/unlink', requireToken, async req => {
    return {
      ...(await d.household.unlinkAccounts(req.apiUser.user_id, req.input.sub_user_id, req.input.main_user_id)),
    };
  });

  router.endpoint('POST /api/v2/settings/household/former/dismiss', requireToken, async req => {
    return { ...(await d.household.discardSeparated(req.apiUser.user_id, req.input.sub_user_id)) };
  });

  router.use('/settings', requireLogin);

  /** For manual comparison; the same value is `fp` in the app's QR code. */
  router.endpoint('GET /api/v2/settings/tls', requireToken, async _req => {
    return { ...(await tlsInfo()) };
  });

  // Empty means "the administrator's default".
  router.endpoint('POST /api/v2/settings/user/theme', requireToken, async req => {
    const uid = req.apiUser.user_id;
    await d.settings.setOwnTheme(uid, req.input.theme);
    return { ...(await d.settings.themeFor(uid)) };
  });

  router.attachOne(buildSettingsGlobalRouter(d));
  return router;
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
    if (r.version !== null && perSession(req)) req.session.sitzungsVersion = r.version;
    return { deleted: r.deleted };
  });
}
