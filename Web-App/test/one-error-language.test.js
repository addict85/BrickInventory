/**
 * The server answers in the language that the requester SHOWS.
 *
 * Counter-checks (measured 10.11.2026, each on its own, reverted):
 *   A  in the German text of too_many_invites `{n}` replaced by `n` → red:
 *      “every entry of the table has both languages and the same placeholders”
 *   B  in api() (api.js) the header Accept-Language deleted (bundle rebuilt)
 *      → red: “the web app tells the server which language it shows”
 */
const test = require('node:test');
const assert = require('node:assert/strict');

test('every entry of the table has both languages and the same placeholders', () => {
  // A missing placeholder means that in one language „{name}" stands on the screen.
  const _req = require('./helpers/sources').buildAndRequire();
  const { ERRORS, errorText } = _req('src/infra/errorTexts.js');
  const CATALOG = { de: _req('src/infra/errorMessagesDe.js').DE, en: _req('src/infra/errorMessagesEn.js').EN };
  const codes = Object.keys(ERRORS);
  assert.ok(codes.length >= 60, `Only ${codes.length} entries — does the table still work?`);
  assert.deepEqual(Object.keys(CATALOG.en).sort(), [...codes].sort(), 'both catalogs name the same codes');
  const skewed = [];
  for (const code of codes) {
    const vars = {};
    for (const language of ['de', 'en']) {
      if (!String(CATALOG[language][code] || '').trim()) skewed.push(`${code}: ${language} missing`);
      for (const [, n] of String(CATALOG[language][code] || '').matchAll(/\{(\w+)\}/g)) vars[n] = `«${n}»`;
    }
    // Filled with all placeholders of both languages, no brace remains in either.
    for (const language of ['de', 'en']) {
      const text = errorText(code, language, vars);
      if (/\{\w+\}/.test(text)) skewed.push(`${code}/${language}: ${text}`);
      for (const n of Object.keys(vars))
        if (!text.includes(`«${n}»`)) skewed.push(`${code}/${language}: {${n}} missing`);
    }
  }
  assert.deepEqual(skewed, []);
});

test('the web app tells the server which language it shows', async () => {
  // Without this header the server would fall back to German, and the table above would be ineffective.
  const { openUi } = require('./helpers/ui');
  for (const language of ['en', 'de']) {
    const { w, calls } = await openUi({}, { language });
    try {
      const api = calls.filter(a => a.url.includes('/api/v2/'));
      assert.ok(api.length >= 5, `only ${api.length} requests`);
      assert.deepEqual(
        api.filter(a => a.headers['Accept-Language'] !== language).map(a => a.url),
        [],
        `without language ${language}`,
      );
    } finally {
      w.close();
    }
  }
});
