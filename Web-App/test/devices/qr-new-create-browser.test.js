/**
 * A QR code created a second time stays: the expiry counter of the first
 * code must not clear it away, nor must the pairing query (every 2 s).
 * Real server, real Chrome; only the lifetime of the first code is shortened to 4 s
 * (response of /qr-token rewritten) so that its counter expires in the test.
 *
 * Counter-check (measured 12.11.2026): the state of the day of accesses.js in which
 * generateQrCode only holds the counter locally and lets it keep running when regenerating
 * → red: “QR code: the second code stays after the first expires”.
 * Counter-checks (08.12.2026): `<script defer src="/vendor/qrcode/qrcode.min.js">` back in the <head>
 *   → red: „QRCode.js loaded at start“; `vendor/qrcode` out of ownScript() (escaping.js) → red: „erster Code“
 *   (Trusted Types refuses the script, the payload stays as text).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

// Without APP_BASE_URL the server refuses the code; http, so that the session cookie applies without TLS.
process.env.APP_BASE_URL = 'http://lego.example.org';

test('QR code: the second code stays after the first expires', { timeout: 180_000 }, async t => {
  const app = await startApp(t, {
    // Without admin rights: an administrator would first have to set up the second factor.
    holding: (db, uid) => db.run('UPDATE users SET is_admin = false WHERE id = $1', [uid]),
  });
  if (app.reason) return t.skip(app.reason);
  const { b, until } = app;

  let generated = 0;
  await b.tab('Fetch.enable', { patterns: [{ urlPattern: '*/v2/auth/qr-token*', requestStage: 'Response' }] });
  b.listener.push(async d => {
    if (d.method !== 'Fetch.requestPaused') return;
    const { requestId } = d.params;
    const { body, base64Encoded } = await b.tab('Fetch.getResponseBody', { requestId });
    const response = JSON.parse(base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body);
    // Only created codes count: the step-up refusal before each passes through unchanged.
    if (d.params.responseStatusCode === 200 && ++generated === 1) response.expires_in = 4;
    await b.tab('Fetch.fulfillRequest', {
      requestId,
      responseCode: d.params.responseStatusCode,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(JSON.stringify(response)).toString('base64'),
    });
  });

  // The app page comes with its part: its button exists once the page is open.
  await b.evaluate(`location.hash = '#/android-app'; true`);
  await until(`typeof document.getElementById('btn-gen-qr')?.onclick === 'function'`, 'QR-Knopf verdrahtet');
  // The library only comes with the first code, not with every start (qr-loader.js).
  assert.equal(
    await b.evaluate(`typeof QRCode === 'undefined' && !document.querySelector('script[src*="qrcode"]')`),
    true,
    'QRCode.js loaded at start',
  );
  const image = `document.querySelector('#qr-code img')?.getAttribute('src') || ''`;
  // Every code takes a fresh proof (step-up); without a factor the password of startApp.
  const create = async () => {
    await b.evaluate(`document.getElementById('btn-gen-qr').click(); true`);
    await until(`document.getElementById('stepup-modal').classList.contains('open')`, 'Step-up');
    await b.evaluate(`document.getElementById('su-pw').value = 'app-Passwort-1';
      document.getElementById('su-confirm').click(); true`);
  };

  await create();
  await until(
    `(${image}).startsWith('data:image/png') && !document.getElementById('btn-gen-qr').disabled`,
    'erster Code',
  );
  const firstItem = await b.evaluate(image);
  await create();
  await until(`(${image}).startsWith('data:image/png') && (${image}) !== ${JSON.stringify(firstItem)}`, 'zweiter Code');
  assert.equal(generated, 2);
  // Five beats of the new counter: by then the first one's (4 s) has expired and the pairing has been asked twice.
  await until(`/4:5[0-5]/.test(document.getElementById('qr-hint').textContent)`, 'neuer Zähler bei 4:55', 150);

  const later = await b.evaluate(`({ image: ${image}, hint: document.getElementById('qr-hint').textContent })`);
  assert.ok(later.image.startsWith('data:image/png'), 'the second code is no longer shown after the first one expires');
  assert.notEqual(later.image, firstItem);
  assert.match(later.hint, /4:5\d/);
});
