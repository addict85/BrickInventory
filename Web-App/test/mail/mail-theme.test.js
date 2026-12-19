/**
 * Emails in the theme of the web app.
 *
 * Counter-checks (measured 08.11.2026, each on its own):
 *   A  brick.primary in src/mail/template.ts set to '#2563eb' → red: “one palette
 *      per theme …” (does not match b600 in shared/design-tokens.json)
 *   B  in emailTemplate again `#2563eb` instead of `${theme.primary}` → red:
 *      “template, button and info box draw in the passed theme”
 *   C  emailBtn without a default for theme (`theme: MailTheme`) → red: the same
 *      check (without a theme the button fails)
 * Counter-checks (22.11.2026, each alone):
 *   D  sendPasswordResetMail with `theme = undefined` instead of mailTheme(k) → red “the theme is loaded …”
 *   E  the catch in mailTheme() removed → red the same test (the mail fails instead of classic)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

const _req = require('../helpers/sources').buildAndRequire();

test("one palette per theme with the web app's primary color", () => {
  const { MAIL_THEMES } = _req('src/mail/template.js');
  assert.deepEqual(Object.keys(MAIL_THEMES).sort(), ['brick', 'classic']);
  // b600 per theme from the design tokens the web app's tokens.css is generated from.
  const { designs } = JSON.parse(fs.readFileSync(path.join(ROOT, '..', 'shared', 'design-tokens.json'), 'utf8'));
  assert.equal(MAIL_THEMES.classic.primary, designs.classic.b600);
  assert.equal(MAIL_THEMES.brick.primary, designs.brick.b600);
});

test('template, button and info box draw in the passed theme', () => {
  const { MAIL_THEMES, emailTemplate, emailBtn, infoBox } = _req('src/mail/template.js');
  const { classic, brick } = MAIL_THEMES;
  for (const [name, build] of /** @type {[string, (theme: string | undefined) => string][]} */ ([
    ['emailTemplate', th => emailTemplate('Titel', 'Vorschau', '<p>x</p>', th)],
    ['emailBtn', th => emailBtn('https://lego.example.org/', 'Los', th)],
    ['infoBox', th => infoBox('Hinweis', th)],
  ])) {
    const withBrick = build(brick);
    assert.ok(withBrick.includes(brick.primary) || withBrick.includes(brick.bg), `${name}: the design does not arrive`);
    assert.ok(
      !withBrick.includes(classic.primary) && !withBrick.includes(classic.bg),
      `${name}: fixed colour of classic`,
    );
    // Without a setting classic applies: a mail should never fail because of the theme.
    assert.equal(build(undefined), build(classic), `${name}: the default is not classic`);
  }
});

test('the theme is loaded when sending, not hard-wired', async t => {
  // Real mail functions with the setting replaced at the mail context: the theme set in the
  // administration reaches every mail; an unreadable setting falls back to classic.
  const { mailFake } = require('../helpers/mail-fake');
  const sent = mailFake();
  const { MAIL_THEMES } = _req('src/mail/template.js');
  const mailer = _req('src/mail/mailer.js');
  const settings = require('../helpers/sources').testContext('mail').settings;
  /** @type {string | null} */
  let theme = 'brick';
  const values = () => ({
    app_theme: theme,
    smtp_host: '192.0.2.25',
    smtp_user: 'versand',
    smtp_from: 'bim@example.org',
  });
  t.mock.method(settings, 'globalValue', async (/** @type {string} */ key, /** @type {unknown} */ fallback) => {
    if (key === 'app_theme' && theme === null) throw new Error('db down');
    return /** @type {Record<string, unknown>} */ (values())[key] ?? fallback ?? null;
  });
  const html = async () => {
    sent.length = 0;
    await mailer.sendVerificationMail('anna@example.org', 'tok', 'http://localhost', 'de');
    await mailer.sendPasswordResetMail('anna@example.org', 'tok', 'http://localhost', 'de');
    const alert = await mailer.buildAlertMail({
      lang: 'de',
      username: 'anna',
      setNumber: '10294-1',
      setName: 'Titanic',
      condition: 'N',
      direction: 'below',
      price: 600,
      threshold: 650,
      currency: 'EUR',
    });
    return [...sent.map(m => m.html), alert.html];
  };
  const brick = await html();
  assert.equal(brick.length, 3, 'not every mail was built');
  for (const h of brick) assert.ok(h.includes(MAIL_THEMES.brick.primary), 'a mail ignores the set theme');
  theme = null;
  for (const h of await html()) assert.ok(h.includes(MAIL_THEMES.classic.primary), 'no fallback to classic');
});
