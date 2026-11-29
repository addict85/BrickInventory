'use strict';
/**
 * No response field without a consumer.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

/**
 * Keys that deliberately no client reads. Each with a reason — the list
 * may only get SHORTER.
 */
const ALLOWED = new Map([
  // Diagnostic endpoints: for operators and curl, not for the UI.
  ['body_check', 'self-check /v1/admin'],
  ['database', 'self-check'],
  ['db_pool', 'connection pool in the health report'],
  ['probes', 'self-check'],
  ['proxy_failures', 'self-check'],
  ['marker', 'self-check'],
  ['hint', 'self-check'],
  ['rate_limit', 'only in the admin report now, no longer in the valuation'],
  // Export file: it is read by the import of THIS server, not by a client.
  ['tokens', 'settings export'],
  // Responses the browser processes or ignores as a whole.
  ['email_sent', 'registration: the flow does not depend on it'],
  ['userId', 'login response; the UI reads the session, not the field'],
  ['never_expires', 'API token management, web app form only'],
  ['token_expires', 'API token management'],
  ['token_last_used', 'API token management'],
  ['instruction', 'single instruction; the list comes via instructions'],
  ['missingImages', 'PDF job: the UI shows etaSeconds, not the number'],
  // Hidden until 14.11.2026, because the check counted every word in the Kotlin source as a reader.
  ['view', 'household state: the clients read parents and sub_accounts'],
  ['deleted', 'deleting a wanted item: the clients reload the list afterwards'],
]);

/** Technical envelopes that stand in almost every response. */
const FRAME = new Set(['success', 'error', 'message', 'ok', 'status', 'data', 'code', 'detail']);

/** @param {string} root @param {string[]} extensions @param {string[]} from */
function files(root, extensions, from) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} d */
  const run = d => {
    let e;
    try {
      e = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const x of e) {
      const p = path.join(d, x.name);
      if (from.some(a => p.includes(a))) continue;
      if (x.isDirectory()) run(p);
      else if (extensions.some(s => x.name.endsWith(s))) out.push(p);
    }
  };
  run(root);
  return out;
}

const OPENS = new Set(['(', '{', '[']);
const CLOSES = new Set([')', '}', ']']);

/** Index behind the bracket that closes the one opened just before `start`. @param {string} s @param {number} start */
function closingIndex(s, start) {
  let depth = 1,
    i = start;
  while (i < s.length && depth > 0) {
    if (OPENS.has(s[i] ?? '')) depth++;
    else if (CLOSES.has(s[i] ?? '')) depth--;
    i++;
  }
  return i;
}

/** The text with everything nested blanked out: foreign object shapes stand there. @param {string} text */
function topLevel(text) {
  let layer = 0;
  let top = '';
  for (const c of text) {
    if (OPENS.has(c)) layer++;
    else if (CLOSES.has(c)) layer--;
    top += layer === 0 ? c : ' ';
  }
  return top;
}

/**
 * Top-level keys from all res.json({…}) of a source — and from
 * `return { success: true, … }`: that is how the services under src/ return the
 * response a route passes on unchanged.
 */
/** @param {string} s @param {RegExp} [re] */
function responseKey(s, re = /res\.json\(\s*\{|return\s*\{(?=\s*success:\s*true)/g) {
  const found = new Set();
  while (re.exec(s) !== null) {
    const i = closingIndex(s, re.lastIndex);
    const top = topLevel(s.slice(re.lastIndex, i - 1));
    for (const k of top.matchAll(/(?:^|,)\s*([A-Za-z_]\w*)\s*:/g)) found.add(k[1]);
  }
  return found;
}

const sources = files(ROOT, ['.ts'], ['node_modules', `${path.sep}dist`, `${path.sep}test`, `${path.sep}scripts`]);
if (sources.length < 40) {
  console.error(
    `❌ Only ${sources.length} TypeScript sources found; path outdated? ` + 'An empty search would be silently green.',
  );
  process.exit(1);
}

/** @type {Map<string, string[]>} */
const whence = new Map();
/** @type {[string, string][]} */
const texts = sources.map(p => [path.relative(ROOT, p), fs.readFileSync(p, 'utf8')]);
// Routes answer with `{ success: true, ...(await dienst(…)) }`: the fields are in the service's return.
const spread = new Set(texts.flatMap(([, s]) => [...s.matchAll(/\.\.\.\(await (?:\w+\.)*(\w+)\(/g)].map(m => m[1])));
for (const [rel, s] of texts) {
  const bodies = [...s.matchAll(/function (\w+)\s*[(<]/g)]
    .filter(m => spread.has(m[1]))
    .map(m => {
      let i = s.indexOf('{', s.indexOf(')', m.index));
      const start = i;
      for (let depth = 0; i < s.length; i++) {
        if (s[i] === '{') depth++;
        else if (s[i] === '}' && --depth === 0) break;
      }
      // Only the return statements of the body itself, not of inner functions.
      const body = s.slice(start, i);
      let depth = 0,
        top = '';
      for (let j = 0; j < body.length; j++) {
        if (body[j] === '{') depth++;
        else if (body[j] === '}') depth--;
        top += depth === 1 && body.startsWith('return', j) ? '§' : body[j];
      }
      return top;
    });
  // A route under routes/ returns the body; the contract router puts it into the envelope.
  // Helper functions stand before the first endpoint; counting starts from there.
  const ab = s.indexOf('.endpoint(');
  const own =
    rel.startsWith(`routes${path.sep}`) && ab >= 0
      ? new Set([...responseKey(s.slice(0, ab)), ...responseKey(s.slice(ab), /res\.json\(\s*\{|return\s*\{/g)])
      : responseKey(s);
  for (const k of [own, ...bodies.map(r => responseKey(r, /§eturn\s*\{/g))].flatMap(m => [...m]))
    whence.set(k, (whence.get(k) || []).concat(rel));
}

const consumer = files(path.join(ROOT, 'public'), ['.js', '.html'], ['app.bundle.js']);
if (consumer.length < 40) {
  console.error(
    `❌ Only ${consumer.length} consumer files found; without them ` +
      'EVERY field would count as unread, and the check would be worthless.',
  );
  process.exit(1);
}
// What the app reads is in shared/app-interface.json (generated from its models).
const appFields = JSON.parse(
  fs.readFileSync(path.join(ROOT, '..', 'shared', 'app-interface.json'), 'utf8'),
).response_fields;
if (!Array.isArray(appFields) || appFields.length < 100) {
  console.error('❌ shared/app-interface.json names hardly any response fields of the app; was it generated?');
  process.exit(1);
}
const customer = [...consumer.map(p => fs.readFileSync(p, 'utf8')), ...appFields].join('\n');

const error = [];
for (const [k, filesList] of [...whence].sort()) {
  if (FRAME.has(k) || ALLOWED.has(k)) continue;
  if (!new RegExp(`\\b${k}\\b`).test(customer)) {
    error.push(`${k}  (${[...new Set(filesList)].slice(0, 2).join(', ')})`);
  }
}
// A permission nobody needs any more is one nobody checks any more.
const tot = [...ALLOWED.keys()].filter(k => !whence.has(k));

if (error.length || tot.length) {
  console.error('❌ Response fields:');
  for (const f of error) {
    console.error(
      `  WITHOUT CONSUMER: ${f}; neither public/js nor the Android app ` +
        'name it. Either the display is missing, or the field (and the ' +
        'computation behind it) goes out of the response.',
    );
  }
  for (const t of tot) console.error(`  DEAD EXCEPTION: ${t}; no response has it any more, remove the line.`);
  process.exit(1);
}
console.log(
  `✅ Response fields: ${whence.size} keys from ${sources.length} sources, ` +
    `${consumer.length} consumer files, ${ALLOWED.size} justified exceptions.`,
);
