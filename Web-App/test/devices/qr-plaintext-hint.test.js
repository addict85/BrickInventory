/**
 * Next to the QR code for the app a hint stands when the server address begins with
 * http:// — the Android app only accepts HTTPS any more. With https://
 * nothing stands there. The TLS area of the settings says the same without HTTPS.
 *
 * Counter-checks:
 *   A  (28.10.2026) the line `klartext.hidden = …` set to `true` → red:
 *      “http:// …”
 *   B  (01.11.2026) qr.klartext_hinweis and tls.ohne_https at the old text
 *      („… geht unverschlüsselt mit“) → red: “http:// …” and “without HTTPS …”
 *   C  (08.11.2026) in settings.js again `let secs = 1800` → red: “the
 *      countdown counts from the server's duration”; settings.qr.hint in de.js
 *      again with „30 Minuten“ → red: there (hint does not name 5 minutes).
 *      That the server names 300 seconds is checked by login-rules-db.test.js.
 *   D  (02.01.2027) `d.leaf_hex` left out of loadTls() → red: “under a public CA the page shows the key …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, view, viewMounted, waitFor } = require('../helpers/ui');

const HEX = Array.from({ length: 16 }, () => 'A1:B2').join(':');

/** @param {string} url */
async function hintFor(url) {
  const o = await openUi({
    '/v2/auth/qr-token': { success: true, url, token: 'abc', expires_in: 300, token_days: null },
  });
  try {
    await viewMounted(o.w, 'app');
    o.d.getElementById('btn-gen-qr').click();
    await waitFor(() => o.d.getElementById('qr-code').textContent.includes('abc'));
    const el = o.d.getElementById('qr-tls-hint');
    return { hidden: el.hidden, text: el.textContent };
  } finally {
    o.w.close();
  }
}

test('http:// gets the hint that the app only accepts HTTPS', async () => {
  const h = await hintFor('http://192.168.1.5:3000');
  assert.equal(h.hidden, false);
  assert.match(h.text, /Android-App verbindet sich nur über HTTPS/);
});

test('https:// gets none', async () => {
  const h = await hintFor('https://lego.example.org');
  assert.equal(h.hidden, true);
  assert.equal(h.text, '');
});

test('without HTTPS the TLS area says that the app only connects via HTTPS', async () => {
  const { w, d } = await openUi({
    '/v2/settings/tls': { success: true, https: false, fp: null },
    '/v2/settings/tokens': { success: true, tokens: [] },
  });
  try {
    await view(w, 'app');
    await waitFor(() => /HTTPS/.test(d.getElementById('tls-surface')?.textContent || ''));
    assert.match(d.getElementById('tls-surface').textContent, /App verbindet sich nur über HTTPS/);
  } finally {
    w.close();
  }
});

test('under a public CA the page shows the key the app may ask to compare', async () => {
  const { w, d } = await openUi({
    '/v2/settings/tls': { success: true, https: true, pairing_available: true, fp: null, leaf_hex: HEX },
    '/v2/settings/tokens': { success: true, tokens: [] },
  });
  try {
    await view(w, 'app');
    await waitFor(() => d.getElementById('tls-check-code'));
    assert.match(d.getElementById('tls-surface').textContent, /Zu installieren ist nichts|nichts zu installieren/i);
    assert.equal(d.getElementById('tls-check-code')?.textContent, `${'A1B2 '.repeat(7)}A1B2`);
    assert.equal(d.getElementById('tls-fp-hex').textContent, HEX);
  } finally {
    w.close();
  }
});

test("the countdown counts from the server's duration, the hint names the same", async () => {
  for (const [language, minutes] of /** @type {[string, RegExp][]} */ ([
    ['de', /5 Minuten gültig/],
    ['en', /valid for 5 minutes/],
  ])) {
    const { w, d } = await openUi(
      {
        '/v2/auth/qr-token': {
          success: true,
          url: 'https://lego.example.org',
          token: 'abc',
          expires_in: 300,
          token_days: null,
        },
      },
      { language },
    );
    try {
      await viewMounted(w, 'app');
      assert.match(d.querySelector('[data-i18n="settings.qr.hint"]').textContent, minutes);
      d.getElementById('btn-gen-qr').click();
      await waitFor(() => d.getElementById('qr-code').textContent.includes('abc'));
      assert.match(
        d.getElementById('qr-hint').textContent,
        /\b5:00\b/,
        "The counter does not start at the server's duration",
      );
    } finally {
      w.close();
    }
  }
});
