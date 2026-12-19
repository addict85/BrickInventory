/**
 * UX review 26 in real Chrome: the jump bar in the account (N5) at phone width and on the desktop, light and
 * dark. It sits below the title (not above the bottom bar), never scrolls sideways (on the phone it wraps and
 * shows one section at a time), and every link brings its heading into view.
 *
 * Counter-checks (measured 15.11.2026, each alone, bundle rebuilt):
 *   A  bar back as <nav> instead of <div role="navigation"> → red: all four subcases (“bar is fixed like
 *      the main navigation”; on the phone it lay over the bottom bar)
 *   B  (16.12.2026) the narrow rule #tab-profile .account-nav{flex-wrap:wrap} removed → red: both 390 px
 *      cases (“bar scrolls sideways”) and “390 px: one section …” (tab cut off at the edge)
 *   D  (16.12.2026) the narrow rule hiding the other [data-account-section] removed → red: “390 px: one
 *      section …” (all seven visible, page 3000 px long)
 *
 * Counter-check (measured 10.12.2026, bundle rebuilt):
 *   C  (measured 10.12.2026) .account-nav back to position:sticky → red: “… px …” (bar sticks) and
 *      “short window …” (bar lies over the text)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

/** @param {number | boolean} width @param {number | boolean} phone
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function size(b, width, phone) {
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: phone ? 844 : 900,
    deviceScaleFactor: 1,
    mobile: phone,
  });
}

const MASS = `(() => {
  const nav = document.querySelector('#tab-profile .account-nav');
  const r = nav.getBoundingClientRect();
  const title = document.querySelector('#tab-profile .ptitle').getBoundingClientRect();
  const links = [...nav.querySelectorAll('a')].map(a => a.getBoundingClientRect());
  return {
    situation: getComputedStyle(nav).position,
    belowTitle: r.top >= title.bottom - 1,
    height: Math.round(r.height),
    linkHeight: Math.round(Math.max(...links.map(l => l.height))),
    lines: new Set(links.map(l => Math.round(l.top))).size,
    rollt: nav.scrollWidth > nav.clientWidth + 1,
    pageWider: document.documentElement.scrollWidth > innerWidth,
    farbe: getComputedStyle(nav.querySelector('a')).color,
    reason: getComputedStyle(document.body).backgroundColor,
  };
})()`;

test('N5 jump bar in the account', { timeout: 240_000 }, async t => {
  const app = await startApp(t, { name: `r26_${process.pid}` });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  for (const [width, phone] of [
    [390, true],
    [1280, false],
  ])
    for (const dark of [false, true]) {
      await t.test(`${width} px ${dark ? 'dark' : 'light'}`, async () => {
        await size(app.b, width, phone);
        await app.b.tab('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }],
        });
        await app.b.evaluate(`location.hash = '#/konto'; true`);
        await app.until(`document.getElementById('tab-profile').classList.contains('active')`, 'Account open');
        await app.settle();
        const m = await app.b.evaluate(MASS);
        // Scrolls with the page: sticky, it lay over the text (user's wish 10.12.2026).
        assert.equal(m.situation, 'static', 'Bar sticks instead of scrolling with the page');
        assert.ok(m.belowTitle, 'Bar is not below the title');
        if (!phone) assert.equal(m.lines, 1, 'Bar wraps');
        assert.ok(m.linkHeight >= 40, `Links too small: ${m.linkHeight} px`);
        assert.equal(m.pageWider, false, 'Page wider than the window');
        assert.equal(m.rollt, false, 'bar scrolls sideways');
        assert.notEqual(m.farbe, m.reason, 'Link color equals the background');
        for (const target of ['account-t-danger', 'account-t-profile']) {
          await app.b.evaluate(`document.querySelector('.account-nav a[data-arg="${target}"]').click(); true`);
          await app.settle(500);
          const situation =
            await app.b.evaluate(`(() => { const r = document.getElementById('${target}').getBoundingClientRect();
            return { upper: r.top, lower: r.bottom, h: innerHeight, focused: document.activeElement.id, hash: location.hash }; })()`);
          assert.equal(situation.focused, target, `${target}: focus`);
          assert.ok(
            situation.upper >= 0 && situation.lower <= situation.h,
            `${target}: not in view (${situation.upper}–${situation.lower})`,
          );
          assert.equal(situation.hash, '#/konto', `${target}: address changed`);
        }
        await app.b.evaluate(`scrollTo(0, 0); true`);
      });
    }
  await t.test('390 px: one section at a time, every tab visible; wide all sections', async () => {
    const SECTIONS = `(() => ({
      shown: [...new Set([...document.querySelectorAll('#tab-profile [data-account-section]')]
        .filter(e => e.checkVisibility()).map(e => e.dataset.accountSection))],
      tabsInside: [...document.querySelectorAll('#tab-profile .account-nav a')]
        .every(a => { const r = a.getBoundingClientRect(); return a.checkVisibility() && r.left >= 0 && r.right <= innerWidth; }),
      current: document.querySelector('#tab-profile .account-nav a[aria-current]')?.dataset.arg,
      height: document.documentElement.scrollHeight,
    }))()`;
    await size(app.b, 390, true);
    await app.b.evaluate(`location.hash = '#/konto'; true`);
    await app.until(`document.getElementById('tab-profile').classList.contains('active')`, 'Account open');
    await app.b.evaluate(`document.querySelector('.account-nav a[data-arg="account-t-pk"]').click(); true`);
    await app.settle(500);
    const phone = await app.b.evaluate(SECTIONS);
    assert.deepEqual(phone.shown, ['account-t-pk']);
    assert.equal(phone.tabsInside, true, 'a tab is cut off or hidden');
    assert.equal(phone.current, 'account-t-pk');
    assert.ok(phone.height < 2000, `page ${phone.height} px long`);
    await size(app.b, 1280, false);
    await app.settle(500);
    assert.equal((await app.b.evaluate(SECTIONS)).shown.length, 7, 'wide, a section is hidden');
  });

  await t.test('short window: the jump bar scrolls away, nothing over the text', async () => {
    // 200 % zoom on a laptop: below 500 px height the header gives way when scrolling down.
    await app.b.tab('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 480,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await app.b.evaluate(`location.hash = '#/hintergrund'; true`);
    await app.until(`document.getElementById('tab-monitor').classList.contains('active')`, 'Background jobs open');
    await app.settle();
    for (const y of [400, 900]) await app.b.evaluate(`scrollTo(0, ${y}); true`);
    await app.until(`document.documentElement.classList.contains('header-remove')`, 'header gives way');
    await app.settle(500);
    const m = await app.b.evaluate(`(() => {
      const bar = document.querySelector('#tab-monitor .account-nav').getBoundingClientRect();
      const nav = document.querySelector('nav:not(.settings-nav)').getBoundingClientRect();
      return { bar: Math.round(bar.top), nav: Math.round(nav.bottom) };
    })()`);
    assert.ok(m.bar < m.nav, `short window: the bar sits at ${m.bar} px below the main bar (${m.nav} px)`);
  });
});
