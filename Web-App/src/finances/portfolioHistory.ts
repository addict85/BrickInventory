import type { Viewer } from '../household';
import { financeOverview, periodFrom } from './overview';
import { legacyHistory } from './portfolio/chartData';
import type { FinancesContext } from './context';

/** The older answer for released apps, built from the same snapshot as /finance/overview:
 * a second calculation is what made chart and cards disagree. */
export async function portfolioHistory(
  k: FinancesContext,
  viewerId: number,
  idsChoice: Viewer | number[],
  period: string,
) {
  const o = await financeOverview(k, viewerId, idsChoice, periodFrom(period));
  const legacy = legacyHistory(o.chart, o.currency);
  return {
    currency: o.currency,
    period,
    ...legacy,
    data_points: o.chart.points.length,
    purchase_total: (o.cards.cost_basis ?? o.cards.total_paid).toFixed(2),
  };
}
