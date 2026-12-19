/**
 * The source link (AGPL-3.0 section 13): login page and account menu point to where the running code
 * is published. SOURCE_URL replaces the project's address for a modified fork; only an https address
 * without credentials is taken; anything else stops the start (ConfigError), like every invalid variable.
 *
 * Counter-checks (measured 08.12.2026, each alone):
 *   A  insertSourceLink() not called in startPageHtml() → red: “every source link carries SOURCE_URL”
 *   B  httpsAddress accepting any URL → red: “… refuses http, credentials and other schemes”
 *   C  the escaping of `"` in insertSourceLink() dropped → red: “a quote cannot leave the attribute”
 * Prerequisite: test DB via TEST_DATABASE_URL (the start page reads the theme).
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testArea, testData, environment, currentConfig } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const DEFAULT = 'https://github.com/addict85/BrickInventory';

/** @param {string} html */
const links = html => [...html.matchAll(/<a\b[^>]*\sdata-source-link\b[^>]*\shref="([^"]*)"/g)].map(m => m[1]);

test('source link on the start page', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  t.after(async () => {
    environment({ SOURCE_URL: undefined });
    await testData()
      .pool.end()
      .catch(() => {});
  });

  await t.test('every source link carries SOURCE_URL', async () => {
    environment({ SOURCE_URL: 'https://code.example.org/fork/brickinventory' });
    const found = links(await testArea('profile').startPageHtml());
    assert.equal(found.length, 2, 'login footer and account menu');
    for (const href of found) assert.equal(href, 'https://code.example.org/fork/brickinventory');
  });

  await t.test('… refuses http, credentials and other schemes', () => {
    for (const bad of ['http://code.example.org/x', 'https://user:pw@code.example.org/x', 'javascript:alert(1)']) {
      assert.throws(() => environment({ SOURCE_URL: bad }), /SOURCE_URL=.* is not an https address/, bad);
    }
    environment({ SOURCE_URL: undefined });
    assert.equal(currentConfig().sourceUrl, DEFAULT);
  });

  await t.test('a quote cannot leave the attribute', async () => {
    environment({ SOURCE_URL: 'https://code.example.org/x?a="onmouseover="alert(1)' });
    const html = await testArea('profile').startPageHtml();
    assert.ok(!/onmouseover="alert/.test(html), 'the quote is escaped');
    assert.equal(links(html).length, 2);
  });
});
