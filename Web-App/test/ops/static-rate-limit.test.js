/**
 * Static files and mail links: the bound in front of the disk-touching static stack answers 429 past its
 * limit per address, and esc() leaves no quote that could end an href in a mail.
 *
 * Counter-checks (17.12.2026, each alone):
 *   E  staticRateLimit() returns a pass-through handler → red “past the bound the static stack answers 429”
 *   F  esc() without the quote replacements → red “a quote in a mail link cannot end the attribute”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const _req = require('../helpers/sources').buildAndRequire();
const { staticRateLimit } = _req('src/http/addressLimit.js');
const { esc } = _req('src/mail/template.js');
const { portOf } = require('../helpers/server');

test('past the bound the static stack answers 429', async () => {
  const app = express();
  app.use(staticRateLimit(3));
  app.get('/app.js', (_req, res) => res.type('js').send('1'));
  const srv = app.listen(0);
  try {
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await fetch(`http://127.0.0.1:${portOf(srv)}/app.js`)).status);
    assert.deepEqual(codes, [200, 200, 200, 429]);
  } finally {
    srv.close();
  }
});

test('a quote in a mail link cannot end the attribute', () => {
  const html = `<a href="${esc('https://x.example/#/household" onclick="alert(1)')}">x</a>`;
  assert.doesNotMatch(html, /href="[^"]*" onclick=/);
  assert.equal(esc(`a"b'c<d>&`), 'a&quot;b&#39;c&lt;d&gt;&amp;');
});
