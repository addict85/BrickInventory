/**
 * The start page names what the app loads next: the build writes js/preload.json (the entry's chunks, each
 * part's chunks, the dictionaries' rests), and the renderer turns it into module preloads, for everyone the
 * entry's, with a session the app's with its texts and stylesheets, the views' in a template the page reads
 * by its address. The entry's modules share a few chunks instead of one per combination of parts.
 *
 * Counter-check (measured 24.12.2026):
 *   A  the 'boot' barrel left out of frontend-split.js (roots get only 'app') → red: “the entry's modules
 *      share a few chunks: 6”
 * Counter-checks (planned, verify in test phase):
 *   B  writePreloads() without `.filter(o => !entry.has(o))` for the parts → red: “no part repeats the
 *      entry's chunks”
 *   C  insertPreloads() without `if (signedIn)` around the app's links → red: “signed out: only the
 *      entry's modules”
 *   D  insertPreloads() reading only the first <template class="part-styles"> → red: “signed in: …”
 *      (the phone's app.mobile.css preload missing)
 *   E  insertPreloads() keeping 'app' in the template → red: “signed in: …” (template names the app)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildDelivery, startupFiles } = require('../../scripts/build-frontend');
const _req = require('../helpers/sources').buildAndRequire();

test('the build lists each part’s chunks, and the entry’s modules share a few chunks', { timeout: 60_000 }, t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preloads-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  buildDelivery(dir, path.join(dir, 'locales'));
  const preloads = JSON.parse(fs.readFileSync(path.join(dir, 'preload.json'), 'utf8'));
  const { startup } = startupFiles(dir);
  const atStart = startup.filter(f => f !== 'app.bundle.js').map(f => `/js/${f}`);

  assert.deepEqual([...preloads.entry].sort(), atStart.sort(), 'the entry list is what the bundle imports');
  assert.ok(preloads.entry.length <= 4, `the entry's modules share a few chunks: ${preloads.entry.length}`);
  for (const part of ['app', 'gallery', 'parts', 'finances', 'setDetail', 'admin'])
    assert.ok(preloads.parts[part]?.length, `${part} names its chunks`);
  for (const [part, chunks] of Object.entries(preloads.parts))
    for (const c of chunks) {
      assert.ok(!preloads.entry.includes(c), `no part repeats the entry's chunks (${part}: ${c})`);
      assert.ok(fs.existsSync(path.join(dir, c.replace(/^\/js\//, ''))), `${c} exists`);
    }
  for (const lang of ['de', 'en', 'fr', 'it']) assert.match(preloads.locales[lang] ?? '', /^\/js\/chunks\/locale-/);
});

const PAGE = `<html><head><title>x</title></head><body>
<template class="part-styles"><link rel="stylesheet" href="/css/app.css?v=1" data-part="app"><link rel="stylesheet" href="/css/gallery.css?v=1" data-part="gallery"></template>
<template class="part-styles"><link rel="stylesheet" href="/css/app.mobile.css?v=1" data-part="app" media="(max-width: 900px)"></template>
<script type="module" src="/js/app.bundle.js?v=1"></script></body></html>`;
const PRELOADS = {
  entry: ['/js/chunks/chunk-BOOT.js'],
  parts: { app: ['/js/chunks/chunk-APP.js'], gallery: ['/js/chunks/chunk-G1.js', '/js/chunks/gallery-entry-X.js'] },
  locales: { de: '/js/chunks/locale-de-A.js', en: '/js/chunks/locale-en-B.js' },
};

test('the start page preloads the entry for everyone and the app with a session', () => {
  const { insertPreloads } = _req('src/profile/indexHtml.js');
  const head = (/** @type {string} */ html) => html.slice(0, html.indexOf('</head>'));
  const modules = (/** @type {string} */ html) =>
    [...head(html).matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map(m => m[1]);

  const out = insertPreloads(PAGE, PRELOADS, false, 'de');
  assert.deepEqual(modules(out), ['/js/app.bundle.js?v=1', '/js/chunks/chunk-BOOT.js'], 'signed out: only the entry');
  assert.ok(!out.includes('part-preloads') && !out.includes('as="style"'), 'signed out: only the entry’s modules');

  const signedIn = insertPreloads(PAGE, PRELOADS, true, 'en');
  assert.deepEqual(
    modules(signedIn),
    ['/js/app.bundle.js?v=1', '/js/chunks/chunk-BOOT.js', '/js/chunks/chunk-APP.js', '/js/chunks/locale-en-B.js'],
    'signed in: the app’s chunks and the texts in the account’s language',
  );
  const styles = [...head(signedIn).matchAll(/<link rel="preload" as="style" href="([^"]+)"([^>]*)>/g)];
  assert.deepEqual(
    styles.map(m => m[1]),
    ['/css/app.css?v=1', '/css/app.mobile.css?v=1'],
    'signed in: the app’s stylesheets, the phone’s too',
  );
  assert.match(styles[1]?.[2] ?? '', /media="\(max-width: 900px\)"/, 'signed in: the phone’s sheet keeps its media');
  const template = /<template id="part-preloads">(.*?)<\/template>/.exec(signedIn)?.[1] ?? '';
  assert.equal(template, '<i data-part="gallery">chunk-G1 gallery-entry-X</i>', 'signed in: the views in the template');

  assert.equal(insertPreloads(PAGE, null, true, 'de'), PAGE, 'without a preload list the page stays as it is');
});
