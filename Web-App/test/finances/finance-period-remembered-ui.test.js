/**
 * The finances' chart period is kept per device: the overview opens with the last choice, without
 * one with a month. The first request already asks for that period, so no second load follows.
 * Real bundle in jsdom.
 *
 * Counter-checks (measured 07.12.2026, each alone, bundle rebuilt):
 *   A  setChartPeriod() without stored.set() → red: “a chosen period is the next visit’s”
 *   B  the initial chartPeriod back to 'max' → red: “without a choice …” (period=max)
 *   C  markPeriod() not called at load → red: “a chosen period …” (the button “Max” stays marked)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');
const { overview } = require('../helpers/overview');

const ANSWERS = { '/v2/finance/overview': overview() };
/** @param {import('../helpers/ui').UiCall[]} calls */
const periods = calls =>
  calls
    .filter(a => a.url.includes('/v2/finance/overview'))
    .map(a => new URL(a.url, 'http://x').searchParams.get('period'));
const marked = (/** @type {import('../helpers/ui').UiDocument} */ d) =>
  [...d.querySelectorAll('.period-choice .period-btn.active')].map(b => b.dataset.period);

/** Opens the finances with what the device remembered. @param {string | null} remembered */
async function finances(remembered) {
  const o = await openUi(ANSWERS, {
    before: w => {
      if (remembered !== null) w.localStorage.setItem('bim_finance_period', remembered);
    },
  });
  await switchTab(o.w, 'finance');
  assert.ok(await waitFor(() => periods(o.calls).length > 0), 'no overview request');
  await o.settle();
  return o;
}

test('without a choice the overview opens with a month', async () => {
  for (const remembered of [null, 'decade']) {
    const { w, d, calls } = await finances(remembered);
    try {
      assert.deepEqual([...new Set(periods(calls))], ['month'], `remembered: ${remembered}`);
      assert.deepEqual(marked(d), ['month']);
    } finally {
      w.close();
    }
  }
});

test('a chosen period is the next visit’s, loaded once', async () => {
  const first = await finances(null);
  let kept;
  try {
    first.d.querySelector('.period-choice .period-btn[data-period="year"]').click();
    assert.ok(await waitFor(() => periods(first.calls).includes('year')));
    kept = first.w.localStorage.getItem('bim_finance_period');
  } finally {
    first.w.close();
  }
  const next = await finances(kept);
  try {
    assert.deepEqual([...new Set(periods(next.calls))], ['year'], 'one period, no month first');
    assert.deepEqual(marked(next.d), ['year']);
  } finally {
    next.w.close();
  }
});
