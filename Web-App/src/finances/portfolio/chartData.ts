import { buildChart } from '../chartData';
import type { financeOverview } from '../overview';

type OverviewChart = Awaited<ReturnType<typeof financeOverview>>['chart'];

/** DD.MM by day, MM/YY by month: the form released apps recognise (localAxis). */
function shortDay(date: string, monthly: boolean) {
  return monthly ? `${date.slice(5, 7)}/${date.slice(2, 4)}` : `${date.slice(8, 10)}.${date.slice(5, 7)}`;
}

/** The overview's chart in the older shape of /portfolio-history, for the released Android app:
 * the same points and heights, so both answers show the same curve. First and last label carry
 * the exact day, as before. */
export function legacyHistory(chart: OverviewChart, currency: string) {
  const n = chart.points.length;
  const step = Math.max(1, Math.ceil(n / 7));
  const monthly = chart.resolution === 'month';
  const sym = currency === 'CHF' ? 'CHF' : currency === 'USD' ? '$' : currency === 'GBP' ? '£' : '€';
  const fmtY = (v: number) => `${sym} ${Math.round(v).toLocaleString('de-CH').replace(/\./g, "'")}`;
  const points = chart.points.map((p, i) => {
    const labeled = i % step === 0 || i === n - 1;
    return {
      x_label: labeled ? shortDay(p.date, monthly && i !== 0 && i !== n - 1) : '',
      value: p.value,
      y_frac: p.y_frac,
    };
  });
  return {
    points,
    y_axis: chart.y_ticks.map(t => ({ label: fmtY(t.value), value: t.value, frac: t.frac })),
    period_change_pct: chart.change?.percent ?? null,
    chart: buildChart([{ name: 'total', rows: chart.points.map(p => ({ recorded_at: p.date, avg_price: p.value })) }]),
  };
}
