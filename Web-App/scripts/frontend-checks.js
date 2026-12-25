'use strict';

// Build checks of the frontend: every module reachable, every handler registered and listed, no inline style.
const fs = require('node:fs');
const path = require('node:path');
const {
  PUBLIC,
  ENTRY,
  SHARE_ENTRY,
  GUEST_ENTRY,
  VIEWS,
  PAGES,
  STANDALONE,
  TIERS,
  isAppModule,
  appModule,
  allScripts,
} = require('./frontend-layout');
const { viewTemplates, partTemplates, allMarkup, assemblePage } = require('./frontend-markup');

/**
 * Checks that every file either hangs in the module graph or is deliberately
 * excluded, and that the layer lists only name files that exist.
 * A newly created .js that nobody imports would otherwise silently be missing.
 */
function checkComplete() {
  const stray = allScripts().filter(f => f.includes('/') && !isAppModule(f));
  if (stray.length) {
    console.error(`[build-frontend] Not in a layer directory (${TIERS.join(', ')}): ${stray.join(', ')}`);
    process.exit(1);
  }
  const used = new Set();
  for (const page of PAGES) assemblePage(used, page);
  const parts = partTemplates();
  const missingPart = parts.filter(f => !fs.existsSync(path.join(VIEWS, f)));
  if (missingPart.length) {
    console.error(`[build-frontend] Parts import missing templates: ${missingPart.join(', ')}`);
    process.exit(1);
  }
  const twice = parts.filter(f => used.has(f));
  if (twice.length) {
    console.error(`[build-frontend] Templates both in the page and in a part: ${twice.join(', ')}`);
    process.exit(1);
  }
  const unused = viewTemplates().filter(f => !used.has(f) && !parts.includes(f) && !PAGES.includes(f));
  if (unused.length) {
    console.error(`[build-frontend] Templates under views/ that nothing includes: ${unused.join(', ')}`);
    process.exit(1);
  }
  // Transitively from main.js: a part's modules hang off its entry, which main.js loads with import().
  const imported = new Set();
  const pending = [path.basename(ENTRY), path.basename(SHARE_ENTRY)];
  while (pending.length) {
    const f = /** @type {string} */ (pending.pop());
    if (imported.has(f) || !fs.existsSync(path.join(PUBLIC, 'js', f))) continue;
    imported.add(f);
    const s = fs.readFileSync(path.join(PUBLIC, 'js', f), 'utf8');
    for (const m of s.matchAll(/from\s+'(\.{1,2}\/[^']+)'|import\s*\(?\s*'(\.{1,2}\/[^']+)'/g))
      pending.push(path.posix.join(path.posix.dirname(f), m[1] || m[2] || ''));
  }
  const orphans = allScripts().filter(f => !STANDALONE.has(f) && !imported.has(f) && f !== 'core/registry.js');
  if (orphans.length) {
    console.error(`[build-frontend] Nicht im Modulgraphen: ${orphans.join(', ')}`);
    console.error('[build-frontend] Import it in js/main.js or list it in STANDALONE.');
    process.exit(1);
  }
}

/** The keys of the top-level entries of an object literal that starts at `open` (`{`). */
function objectKeys(/** @type {string} */ s, /** @type {number} */ open) {
  const keys = [];
  let depth = 0;
  let entry = '';
  for (let i = open; i < s.length; i++) {
    const c = s[i] ?? '';
    depth += bracketStep(c);
    const ends = depth === 0 || (depth === 1 && c === ',');
    if (!ends) {
      if (!(depth === 1 && c === '{' && i === open)) entry += c;
      continue;
    }
    const key = /^\s*(?:async\s+)?([A-Za-z_$][\w$]*)/.exec(entry)?.[1];
    if (key) keys.push(key);
    entry = '';
    if (depth === 0) return keys;
  }
  return keys;
}

/** @param {string} c @returns {number} */
function bracketStep(c) {
  if (!c) return 0;
  if ('{(['.includes(c)) return 1;
  return '})]'.includes(c) ? -1 : 0;
}

/**
 * The dispatcher (js/generic/actions.js) rejects a non-click handler that ACTION_EVENTS does not list for
 * its event, with only a console warning: every such name in the markup must stand there, and every entry
 * must still be used, or the list outlives the markup.
 * @param {string[]} texts markup and modules without comments
 * @param {Record<string, string[]>} events ACTION_EVENTS from js/core/action-events.js
 * @param {Set<string>} [own] names the log viewer dispatches itself, in its own window
 * @returns {string[]}
 */
function actionEventProblems(texts, events, own = new Set()) {
  /** @type {Map<string, Set<string>>} */
  const used = new Map(Object.keys(events).map(type => [type, new Set()]));
  for (const s of texts)
    for (const m of s.matchAll(/data-(change|input|blur|keydown)="([A-Za-z_$][\w$]*)"/g))
      used.get(m[1] ?? '')?.add(m[2] ?? '');
  return [...used].flatMap(([type, names]) => eventListProblems(type, names, events[type] ?? [], own));
}

/** @param {string} type @param {Set<string>} names @param {string[]} listed @param {Set<string>} own */
function eventListProblems(type, names, listed, own) {
  const missing = [...names].filter(n => !listed.includes(n) && !own.has(n));
  const unused = listed.filter(n => !names.has(n));
  return [
    ...missing.map(n => `data-${type}="${n}" is missing from ACTION_EVENTS.${type} (js/core/action-events.js)`),
    ...unused.map(n => `ACTION_EVENTS.${type} lists ${n}, but no markup has data-${type}="${n}"`),
  ];
}

/**
 * Every handler name in the markup (data-click="…" etc. in index.html and the templates) must be
 * registered by some registerActions({ … }): the dispatcher ignores an unknown name, so the button
 * would silently do nothing. The log viewer runs in its own window with its own table.
 */
function checkActions() {
  const own = new Set(['loadLogs', 'renderLogs', 'toggleAuto', 'toggleLevel']);
  const named = new Set();
  const registered = new Set();
  const texts = [
    ...allMarkup(),
    ...[...appModule().map(m => `js/${m}`), SHARE_ENTRY, `js/${GUEST_ENTRY}`].map(f =>
      fs.readFileSync(path.join(PUBLIC, f), 'utf8'),
    ),
  ].map(text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1'));
  const { ACTION_EVENTS } = require(path.join(PUBLIC, 'js', 'core', 'action-events.js'));
  const events = actionEventProblems(texts, ACTION_EVENTS, own);
  if (events.length) {
    console.error(`[build-frontend] ${events.join('\n[build-frontend] ')}`);
    process.exit(1);
  }
  for (const s of texts) {
    for (const m of s.matchAll(/data-(?:click|change|input|blur|keydown)="([A-Za-z_$][\w$]*)"/g)) named.add(m[1]);
    for (const m of s.matchAll(/registerActions\(\{/g))
      for (const k of objectKeys(s, (m.index ?? 0) + m[0].length - 1)) registered.add(k);
  }
  const missing = [...named].filter(n => !registered.has(n) && !own.has(n)).sort();
  if (missing.length) {
    console.error(`[build-frontend] Handlers in the markup that no registerActions() registers: ${missing.join(', ')}`);
    process.exit(1);
  }
}

/**
 * The CSP drops style attributes, and js/core/styles.js no longer turns data-style into one: such an
 * attribute would silently do nothing. Visibility goes through `hidden`, layout through classes.
 */
function checkNoInlineStyle() {
  const files = appModule().map(m => `js/${m}`);
  const found = [
    ...(allMarkup().some(m => /\bdata-style=/.test(m)) ? ['views/'] : []),
    ...files.filter(f => /\bdata-style=/.test(fs.readFileSync(path.join(PUBLIC, f), 'utf8'))),
  ];
  if (found.length) {
    console.error(`[build-frontend] data-style has no effect (use hidden or a class): ${found.join(', ')}`);
    process.exit(1);
  }
}

module.exports = { checkComplete, actionEventProblems, checkActions, checkNoInlineStyle };
