// What the finances tab fetches: the sets valuation and one overview snapshot, and the sums from it.
import { api } from '../../generic/api.js';
import { scopeQuery } from '../../components/account-filter.js';
import { overviewQuery } from '../../components/value-curve.js';
import { isGuest } from '../../core/share-mode.js';

/** The sections' sums and the grand total, as the overview sends them; the rows come from the valuations.
 * @param {import('../../components/finance-metrics.js').Overview} o */
export function sumsFrom(o) {
  const s = o.sections;
  return {
    purchase: { sets: s.sets.purchase, parts: s.parts.purchase, figs: s.figs.purchase, all: o.cards.total_paid },
    value: { sets: s.sets.value, parts: s.parts.value, figs: s.figs.value, all: o.cards.total_market_value },
    basis: {
      withoutMarket: o.positions.without_market_price,
      partial: o.cards.value_partial || o.cards.cost_partial,
      valued: o.positions.valued,
      total: o.positions.total,
      costBasis: o.cards.cost_basis,
      marketValue: o.cards.market_value,
    },
  };
}

/** Sets valuation and the overview; the overview brings the valued parts and figures of its own snapshot
 * along (`pieces=1`), so the server values them once. A guest's route takes no `pieces`: it reads them apart. */
export async function financeRequests() {
  const scope = scopeQuery('finance');
  if (isGuest()) {
    const [d, partsVal, figsVal, overview] = await Promise.all([
      api('GET', `/v2/finance/valuation${scope}`),
      api('GET', `/v2/finance/parts-valuation${scope}`),
      api('GET', `/v2/finance/minifigs-valuation${scope}`),
      api('GET', `/v2/finance/overview?${overviewQuery()}`),
    ]);
    return { d, overview, parts: partsVal.success ? partsVal.parts : [], figs: figsVal.success ? figsVal.figs : [] };
  }
  const [d, overview] = await Promise.all([
    api('GET', `/v2/finance/valuation${scope}`),
    api('GET', `/v2/finance/overview?${overviewQuery()}&pieces=1`),
  ]);
  if (!overview.success || overview.pieces) return { d, overview, ...(overview.pieces ?? { parts: [], figs: [] }) };
  // Without pieces (an older server) they come apart, as before.
  const [partsVal, figsVal] = await Promise.all([
    api('GET', `/v2/finance/parts-valuation${scope}`),
    api('GET', `/v2/finance/minifigs-valuation${scope}`),
  ]);
  return { d, overview, parts: partsVal.success ? partsVal.parts : [], figs: figsVal.success ? figsVal.figs : [] };
}
