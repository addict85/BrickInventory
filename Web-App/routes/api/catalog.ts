import { accessGuards } from '../../src/account/http/inbox';
import { pageQueue } from '../../src/account/http/requestLimits';
import { contractRouter } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';

export function buildCatalogRouter(d: Pick<Services, 'account' | 'login' | 'accesses' | 'catalog'>) {
  const router = contractRouter('/api/v2', accessGuards(d));

  router.endpoint('GET /api/v2/catalog/meta', async _req => {
    return await d.catalog.catalogMeta();
  });

  router.endpoint('GET /api/v2/catalog/year-distribution', async req => {
    const q = req.queryArgs;
    const years = await d.catalog.yearDistribution(
      req.apiUser.user_id,
      { q: (q.q ?? '').trim(), themeId: q.theme_id || null },
      q.sort !== 'year_asc',
    );
    return { years };
  });

  router.endpoint('GET /api/v2/catalog/sets', pageQueue, async req => {
    const q = req.queryArgs;
    const page = Math.max(1, q.page ?? 1);
    const limit = Math.min(200, Math.max(1, q.page_size ?? q.limit ?? 60));
    const pageNo = await d.catalog.catalogPage(
      req.apiUser.user_id,
      {
        q: (q.q ?? '').trim(),
        themeId: q.theme_id || null,
        yearFrom: q.year_from || null,
        yearTo: q.year_to || null,
      },
      q.sort,
      page,
      limit,
      { cursor: q.cursor, with_total: q.with_total },
    );
    return { ...pageNo };
  });

  router.endpoint('GET /api/v2/catalog/sets/:setNumber', async req => {
    const set = await d.catalog.catalogSet(req.apiUser.user_id, req.pathArgs.setNumber);
    // `set: null`: Rebrickable knows the number, the local catalog does not have it yet.
    if (!set) await d.catalog.checkMissingSet(req.pathArgs.setNumber);
    return { set };
  });

  // Links for a whole catalog page from one query, without a BrickLink call.
  router.endpoint('GET /api/v2/catalog/bricklink', async req => {
    const raw = (req.queryArgs.sets ?? '').trim();
    if (!raw) {
      return { links: {} };
    }
    const map = await d.catalog.resolveBlLinks(
      raw
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
        .slice(0, 500),
    );
    return { links: Object.fromEntries(map) };
  });
  return router;
}
