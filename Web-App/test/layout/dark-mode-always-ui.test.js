/**
 * The dark mode “always dark” also works with a light system, real bundle in jsdom.
 *
 * Counter-checks (measured 05.11.2026, each alone, bundle rebuilt):
 *   A  in theme-boot `w === 'always' ||` removed → red: “always dark”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, tick } = require('../helpers/ui');

test('always dark', async () => {
  const o = await openUi(
    {},
    {
      browserLanguage: 'de-DE',
      // The boot script stands in index.html in the <head>, not in the bundle; here it runs as there before everything else.
      before: w => {
        w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
        w.document.documentElement.setAttribute('data-theme', 'classic');
        w.eval(
          require('node:fs').readFileSync(
            require('node:path').join(__dirname, '..', '..', 'public', 'js', 'theme-boot.js'),
            'utf8',
          ),
        );
      },
    },
  );
  try {
    const choice = o.d.getElementById('dark-choice');
    assert.ok(
      [...choice.options].some(x => x.value === 'always'),
      'no choice „Immer dunkel“',
    );
    choice.value = 'always';
    choice.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    await tick(10);
    assert.ok(o.d.documentElement.hasAttribute('data-dark'), 'light system, still not dark');
    choice.value = 'server';
    choice.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    await tick(10);
    assert.ok(!o.d.documentElement.hasAttribute('data-dark'));
  } finally {
    o.w.close();
  }
});
