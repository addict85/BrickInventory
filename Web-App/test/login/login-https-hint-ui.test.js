/**
 * The hint without HTTPS stands on the login page already, for a plain IP and for any
 * http address, not on the own machine (nothing travels a network there) and not for https, on the real bundle in jsdom.
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  withoutHttps() only with isSecureContext (without location.protocol) → red: “hint without HTTPS …”
 *      at “http, marked secure” (hint hidden)
 *   B  hint login-without-https never shown → red: “hint without HTTPS …” in both cases without HTTPS
 *   C  readableOnTheWay() without the host check → red: “hint without HTTPS …” at localhost
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

/** @param {Element} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

test('hint without HTTPS already on the login page', async t => {
  for (const [fall, url, sicher, visible] of /** @type {[string, string, boolean, boolean][]} */ ([
    ['http://localhost', 'http://localhost/', true, false],
    ['http, marked secure by the browser', 'http://brick.lan/', true, true],
    ['http über eine IP (kein sicherer Kontext)', 'http://192.168.1.20/', false, true],
    ['https', 'https://brick.example.org/', true, false],
  ])) {
    await t.test(fall, async () => {
      const { w, d } = await openUi(
        {},
        { loggedIn: false, url, before: w => Object.defineProperty(w, 'isSecureContext', { value: sicher }) },
      );
      try {
        await waitFor(() => typeof d.getElementById('btn-login')?.onclick === 'function');
        const h = d.getElementById('login-without-https');
        assert.equal(!h.hidden, visible);
        if (visible) assert.match(text(h), /Verbindung unverschlüsselt/);
      } finally {
        w.close();
      }
    });
  }
});
