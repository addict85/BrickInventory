import type { Viewer } from '../household';
import { financeOverview, periodFrom } from './overview';
import { legacyHistory } from './portfolio/chartData';
import type { FinancesContext } from './context';

type Overview = Awaited<ReturnType<typeof financeOverview>>;

/** The older answer for released apps, from the same snapshot as /finance/overview: a second
 * calculation is what made chart and cards disagree. */
export function legacyPortfolioHistory(o: Overview, period: string) {
  return {
    currency: o.currency,
    period,
    ...legacyHistory(o.chart, o.currency),
    data_points: o.chart.points.length,
    purchase_total: (o.cards.cost_basis ?? o.cards.total_paid).toFixed(2),
  };
}

export async function portfolioHistory(
  k: FinancesContext,
  viewerId: number,
  idsChoice: Viewer | number[],
  period: string,
) {
  return legacyPortfolioHistory(await financeOverview(k, viewerId, idsChoice, periodFrom(period)), period);
}
