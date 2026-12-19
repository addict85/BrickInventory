/**
 * The guest page of a share (views/share.html, share.css) in Chrome, the same measurements
 * as ui-check.js (axe-core at every level, layout and contrast, keyboard), one file per design and
 * device: each state of the page light and dark: no link, the landing, a wrong code, the server away,
 * every shared view, the set dialog, and the end after leaving.
 *
 * Counter-checks (15.12.2026; A and B together on classic/phone, C on classic/computer, D on brick/phone;
 * bundle rebuilt, then reverted):
 *   A  share.css .share-logout-text back to display:none on the phone → every viewer state red (axe
 *      button-name: #share-logout)
 *   B  share.css .share-until back to color:var(--mut) → every viewer state red (contrast 4.37:1 on the
 *      banner)
 *   C  views/share.html without the heading of #share-unreachable → “Server weg” red (axe
 *      page-has-heading-one)
 *   D  brick.css focused card field back to --b400 → brick/phone “Code falsch” red (field edge 2.68:1)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('./app-browser');
const { patternHousehold } = require('./inventory');
const { newShare, sha, CODE } = require('./guest');
const { AXE_RUN, LAYOUT, tabCheck } = require('./layout-measurement');

/** Width, height and mobile emulation per device. @type {Record<'calculator' | 'phone', [number, number, boolean]>} */
const DEVICES = { calculator: [1280, 900, false], phone: [390, 844, true] };
const ALL_VIEWS = ['sets', 'parts', 'minifigs', 'wanted', 'finances'];

/** @param {string} sel */
const click = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
/** @param {string} id */
const visible = id => `!!document.getElementById('${id}') && !document.getElementById('${id}').closest('[hidden]')`;
/** The page loads the active design only; whoever sets data-theme needs the others' styles too. */
const LOAD_DESIGNS = `(() => { const v = document.getElementById('theme-styles');
  return Promise.all([...v.content.querySelectorAll('link')].map(l => new Promise(r => {
    l.onload = l.onerror = r; v.before(document.adoptNode(l)); }))).then(() => true); })()`;

/** Registers the test for one design (as theme-boot.js names it) and one device.
 * @param {string} design
 * @param {'calculator' | 'phone'} device
 */
function checkShareUi(design, device) {
  test(`guest page ${design}, ${device}: axe and layout`, { concurrency: 1, timeout: 600_000 }, async t => {
    let owner = 0;
    const app = await startApp(t, {
      // An account name: 'farbfaecher' with 'calculator' and a long pid passed the 32 characters.
      name: `sui_${design}_${device[0]}_${process.pid}`,
      holding: async (/** @type {import('./db').TestDb} */ db, /** @type {number} */ uid) => {
        owner = uid;
        await patternHousehold(db, uid);
      },
    });
    if (app.reason) {
      t.skip(app.reason);
      return;
    }
    const { b, until, settle, db, port } = app;
    const origin = `http://127.0.0.1:${port}`;
    const [w, h, mobileView] = DEVICES[device];
    await b.tab('Emulation.setDeviceMetricsOverride', {
      width: w,
      height: h,
      deviceScaleFactor: 1,
      mobile: mobileView,
    });
    await b.tab('Emulation.setUserAgentOverride', { userAgent: '', acceptLanguage: 'de-DE' });

    /** A fresh load of the guest page, without the owner's session. */
    const open = async (fragment = '') => {
      await b.tab('Page.navigate', { url: 'about:blank' });
      await until(`location.href === 'about:blank'`, 'blank page');
      await b.tab('Page.navigate', { url: `${origin}/share${fragment}` });
      await until(`document.readyState === 'complete' && !!document.getElementById('theme-styles')`, 'guest page');
      await b.evaluate(LOAD_DESIGNS);
    };
    /** Measures the page as it stands, light and dark, and the keyboard once.
     * @param {string} name
     */
    const measure = async name => {
      await settle();
      /** @type {string[]} */
      const findings = [];
      for (const dark of [false, true]) {
        await b.evaluate(
          `document.documentElement.setAttribute('data-theme', '${design}'); document.documentElement.toggleAttribute('data-dark', ${dark}); true`,
        );
        await b.evaluate(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
        const where = dark ? 'dunkel' : 'hell';
        for (const f of await b.evaluate(LAYOUT(mobileView))) findings.push(`${where}: ${f}`);
        for (const f of await b.evaluate(AXE_RUN)) findings.push(`${where}: axe ${f}`);
      }
      await b.evaluate(`document.documentElement.removeAttribute('data-dark'); true`);
      for (const f of await tabCheck(b)) findings.push(`Tastatur: ${f}`);
      await t.test(name, () => assert.deepEqual(findings, []));
    };

    await b.tab('Network.clearBrowserCookies');
    await open();
    await until(visible('share-ended'), 'no link');
    await measure('ohne Link');

    const share = await newShare(db, owner, { views: ALL_VIEWS, prices: true });
    await open(`#t=${share.token}`);
    await until(visible('share-request'), 'landing');
    await measure('Landing');

    await b.evaluate(click('#share-request'));
    await until(visible('share-code'), 'code field');
    await b.evaluate(`document.getElementById('share-code').value = '000000'; true`);
    await b.evaluate(click('#share-confirm'));
    await until(visible('share-error'), 'wrong code');
    await measure('Code falsch');

    await db.run('UPDATE share_codes SET code_hash = $2 WHERE share_id = $1', [share.id, sha(`${share.id}:${CODE}`)]);
    await b.evaluate(`document.getElementById('share-code').value = '${CODE}'; true`);
    await b.evaluate(click('#share-confirm'));
    await until(visible('share-viewer'), 'viewer');
    await until(`document.querySelectorAll('#gallery .sc').length > 0`, 'shared sets');
    for (const [name, tab] of [
      ['Sammlung', 'gallery'],
      ['Teile', 'parts'],
      ['Minifiguren', 'minifigs'],
      ['Merkliste', 'wanted'],
      ['Finanzen', 'finance'],
    ]) {
      await b.evaluate(click(`.ntab[data-tab="${tab}"]`));
      await until(`!!document.querySelector('#tab-${tab}.active')`, name);
      await measure(`Ansicht ${name}`);
    }
    await b.evaluate(click('.ntab[data-tab="gallery"]'));
    await until(`document.querySelectorAll('#gallery .sc').length > 0`, 'shared sets');
    await b.evaluate(click('#gallery [data-click="openModal"]'));
    await until(
      `document.getElementById('set-modal').classList.contains('open') && !!document.querySelector('#m-det dl')`,
      'set dialog',
    );
    await measure('Set-Detail');
    await b.evaluate(`document.querySelector('#set-modal [data-dialog-close]').click(); true`);

    // The server away on a reload: its own page, not the request for the link.
    await b.tab('Network.setBlockedURLs', { urls: ['*/api/*'] });
    await open();
    await until(visible('share-unreachable'), 'server away');
    await measure('Server weg');
    await b.tab('Network.setBlockedURLs', { urls: [] });
    await b.evaluate(click('#share-retry'));
    await until(visible('share-viewer'), 'viewer again');
    await sleep(200);

    await b.evaluate(click('#share-logout'));
    await until(visible('share-ended'), 'end');
    await measure('Ende');
  });
}

module.exports = { checkShareUi };
