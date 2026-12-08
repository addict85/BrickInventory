/**
 * The start screen names the catalog load's step in the reader's language: the server sends it as
 * codes (`step_parts`) only. Real bundle in jsdom.
 *
 * Counter-check (measured 07.12.2026, bundle rebuilt): in start-box.js showStartupMain() back to
 * `s.step || …` with a German `step` in the answer → red: “an English reader …” (the German sentence
 * stands there). Since the server sends no `step`, the answer here has none either.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('./helpers/ui');

test('an English reader sees the step in English, also in the sub bar', async () => {
  const state = { ready: false };
  const o = await openUi(
    {
      '/v2/startup-status': () => ({
        ready: state.ready,
        step_parts: [{ code: 'csv_colors' }, { code: 'csv_downloading' }],
        progress: 0.2,
        total: 8,
        sub: '37%',
      }),
      '/v2/auth/me': { loggedIn: false },
    },
    { loggedIn: false, language: 'en' },
  );
  try {
    const step = () => o.d.getElementById('startup-step')?.textContent;
    assert.ok(await waitFor(() => step() === 'Loading colours… · Downloading…'), `step: ${step()}`);
    assert.equal(o.d.getElementById('startup-sub')?.textContent, 'Loading colours… · Downloading…');
    state.ready = true;
    assert.ok(await waitFor(() => o.d.getElementById('login-screen').style.display === 'flex', 3000));
  } finally {
    o.w.close();
  }
});
