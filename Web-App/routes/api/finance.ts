import { ERRORS, responseLanguage, errorText, type ErrorCode } from '../../src/infra/errorTexts';
import { viewOf, accessGuards, pageQueue } from '../../src/account/http';
import { singleValue } from '../../src/infra/validate';
import { pageByCursor, rowIdentity } from '../../src/infra/page';
import { contractRouter } from '../../src/http/contractRouter';
import { periodFrom } from '../../src/finances';
import type { Services } from '../../src/services';

/** Price errors come with a code from the valuation; the text follows the request's language, not the server's. */
function translated<T extends { error?: unknown; error_code?: unknown }>(
  rows: T[],
  req: Parameters<typeof responseLanguage>[0],
): T[] {
  const language = responseLanguage(req);
  return rows.map(row =>
    typeof row.error_code === 'string' && row.error_code in ERRORS
      ? { ...row, error: errorText(row.error_code as ErrorCode, language) }
      : row,
  );
}

export function buildFinanceRouter(d: Pick<Services, 'account' | 'login' | 'accesses' | 'finances'>) {
  const router = contractRouter('/api/v2', accessGuards(d));
  const queue = pageQueue('finances');

  router.endpoint('GET /api/v2/finance/valuation', queue, async req => {
    const data = await d.finances.valueSets(req.apiUser.user_id, viewOf(req), req.queryArgs.cursor);
    // No `rate_limit` in the response: it cost three queries per call and
    // is shown in the monitoring.
    const { entries: sets, ...page } = pageByCursor(translated(data.sets, req), req.queryArgs, rowIdentity);
    // total_value is a required field of the released app (android-v2026.11.30): without it the
    // whole response fails to decode there. It goes once that version is no longer in use.
    return { total_value: data.totals.qty_avg, value_total: Number(data.totals.qty_avg), ...data, sets, ...page };
  });

  router.endpoint('GET /api/v2/finance/parts-valuation', queue, async req => {
    const data = await d.finances.valueParts(req.apiUser.user_id, viewOf(req));
    const { entries: parts, ...page } = pageByCursor(translated(data.parts, req), req.queryArgs, rowIdentity);
    return { ...data, parts, ...page };
  });

  router.endpoint('GET /api/v2/finance/minifigs-valuation', queue, async req => {
    const data = await d.finances.valueMinifigs(req.apiUser.user_id, viewOf(req));
    const { entries: figs, ...page } = pageByCursor(translated(data.figs, req), req.queryArgs, rowIdentity);
    return { ...data, figs, ...page };
  });

  router.endpoint('GET /api/v2/finance/pnl', queue, async req => {
    const data = await d.finances.gainAndLoss(req.apiUser.user_id, viewOf(req));
    const { entries: sets, ...page } = pageByCursor(data.sets, req.queryArgs, rowIdentity);
    return { ...data, sets, ...page };
  });

  router.endpoint('GET /api/v2/finance/overview', queue, async req => {
    const period = periodFrom(singleValue(req.queryArgs.period, 'max'));
    const pieces = req.queryArgs.pieces === true;
    const { pieces: rows, ...data } = await d.finances.financeOverview(req.apiUser.user_id, viewOf(req), period, {
      pieces,
    });
    return rows ? { ...data, pieces: rows } : data;
  });

  router.endpoint('GET /api/v2/finance/curve', queue, async req => {
    const period = periodFrom(singleValue(req.queryArgs.period, 'max'));
    const o = await d.finances.financeOverview(req.apiUser.user_id, viewOf(req), period, { reuseBasis: true });
    return { as_of: o.as_of, currency: o.currency, chart: o.chart };
  });
  return router;
}
