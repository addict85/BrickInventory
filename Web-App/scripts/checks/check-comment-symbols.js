#!/usr/bin/env node
'use strict';

/**
 * A comment that names a symbol (`ending`, prepareDatabase(), `TOKEN_IDLE_DAYS`) points the reader at
 * code; after a rename it points at nothing and nobody notices. Every such name must occur as code
 * (identifier, property, string) somewhere in the repository, or as a word in SQL or JSON. Checked are
 * names in backticks that look like code (camelCase, snake_case, ALL_CAPS, `name()`), bare camelCase
 * words, which in this code base are always names, and bare calls such as name() or a.b(k, uid) in any
 * spelling. `npm run lint` runs it.
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseSync } = require('@swc/core');

const ROOT = path.join(__dirname, '..', '..');
/** Where comments are checked; a test header's counter-check must name code that still exists, or nobody
 * can repeat it. */
const CHECKED = [
  'server.ts',
  'src',
  'routes',
  'jobs',
  'db',
  'clients',
  'startup',
  'public/js',
  'public/i18n.js',
  'scripts',
  'test',
];
/** Where names may be defined or used; comments in here never count as a definition. */
const CODE = [...CHECKED, 'types', 'frontend-types', 'public/locales', '.dependency-cruiser.cjs', '../.github/scripts'];
/** Words in these count as known: SQL columns, JSON keys of shared contracts, compiler options. */
const WORDS = ['db', '../shared', 'docs/openapi-v2.json', 'tsconfig.json'];
/** Folders whose shell scripts count as code: the start and operator scripts' functions. */
const SHELL = ['.', 'scripts'];
/** Names from outside the repository that comments explain: the WebAuthn user field, the field of an
 * Android key attestation, the Kotlin client's JSON option, the Android keystore's key export. */
const FOREIGN = new Set([
  'displayName',
  'attestationApplicationId',
  'ignoreUnknownKeys',
  'PublicKey',
  'getEncoded',
  // The attestation's other fields and the X.509 extensions the tests build.
  'noAuthRequired',
  'userAuthType',
  'osPatchLevel',
  'getCertificateChain',
  'digitalSignature',
  'nameConstraints',
  // Options of npm, Biome, kotlinx.serialization and Caddy, and the plural suffix of i18n keys.
  'devDependency',
  'organizeImports',
  'encodeDefaults',
  'trusted_proxies_strict',
  'x_one',
]);
const SKIP = /(?:^|\/)(?:node_modules|dist|coverage|fixtures|chunks)(?:\/|$)|\.bundle\.js$/;

/** @param {string} p @param {(f: string) => boolean} want @returns {string[]} */
function walk(p, want) {
  const abs = path.resolve(ROOT, p);
  if (SKIP.test(abs) || !fs.existsSync(abs)) return [];
  if (fs.statSync(abs).isFile()) return want(abs) ? [abs] : [];
  return fs.readdirSync(abs).flatMap(n => walk(path.join(abs, n), want));
}
/** The shell scripts directly in a folder. @param {string} dir */
const shellScripts = dir =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter(n => n.endsWith('.sh'))
        .map(n => path.join(dir, n))
    : [];
const isScript = (/** @type {string} */ f) => /\.(?:[cm]?js|ts)$/.test(f) && !f.endsWith('.d.ts.map');

/** The text a literal node carries (string, template part, regex), else null. @param {any} n */
function literalText(n) {
  if (n.type === 'StringLiteral') return String(n.value);
  if (n.type === 'TemplateElement') return String(n.raw);
  if (n.type === 'RegExpLiteral') return String(n.pattern);
  return null;
}

/** Byte ranges [start, end) of the literals of a parsed tree, and the names of its code nodes.
 * @param {any} n @param {number} base @param {Set<string>} names @param {[number, number][]} literals */
function collect(n, base, names, literals) {
  if (!n || typeof n !== 'object') return;
  if (n.type === 'Identifier' || n.type === 'PrivateName') names.add(String(n.value ?? n.id?.value ?? ''));
  const text = literalText(n);
  if (text !== null) {
    for (const w of text.match(/[A-Za-z_$][\w$]*/g) ?? []) names.add(w);
    literals.push([n.span.start - base, n.span.end - base]);
  }
  for (const v of Object.values(n)) if (v && typeof v === 'object') collect(v, base, names, literals);
}

/** Names of all code nodes, and all comments with their line. Comments are found in the text outside
 * the literals the parser saw, so a `//` inside a string or regex is no comment. @param {string} file */
function scan(file, text = fs.readFileSync(file, 'utf8')) {
  const PREFIX = '0;';
  // A shebang is a comment of the same length to the parser.
  const tree = parseSync(PREFIX + text.replace(/^#!/, '//'), {
    syntax: file.endsWith('.ts') ? 'typescript' : 'ecmascript',
  });
  const base = (tree.body[0]?.span.start ?? 0) + Buffer.byteLength(PREFIX);
  /** @type {Set<string>} */
  const names = new Set();
  /** @type {[number, number][]} */
  const literals = [];
  collect(tree.body, base, names, literals);
  const blank = Buffer.from(text);
  for (const [a, b] of literals) blank.fill(0x20, Math.max(0, a), Math.max(0, b));
  const plain = blank.toString('utf8');
  const comments = [];
  for (const m of plain.matchAll(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g))
    comments.push({ line: plain.slice(0, m.index).split('\n').length, body: m[0] });
  return { names, comments };
}

/** Does a word look like a code name rather than prose? @param {string} w @param {boolean} called */
const looksLikeCode = (w, called) =>
  w.length >= 3 && (called || /[a-z][A-Z]/.test(w) || /[a-z]_[a-z]/.test(w) || /^[A-Z][A-Z0-9]*_[A-Z0-9_]+$/.test(w));

/** The code names a comment holds, with their offset: in backticks `a`, `a()`, `a.b.c()`, and bare
 * camelCase words (not after "@", which starts a JSDoc tag). @param {string} body */
function quotedNames(body) {
  const out = [];
  for (const m of body.matchAll(/`([^`\n]+)`/g)) {
    const shape = /^((?:[A-Za-z_$][\w$]*\.)*[A-Za-z_$][\w$]*)(\([^()]*\))?$/.exec((m[1] ?? '').trim());
    if (!shape) continue;
    const parts = (shape[1] ?? '').split('.');
    parts.forEach((w, i) => {
      if (looksLikeCode(w, !!shape[2] && i === parts.length - 1)) out.push({ name: w, at: m.index });
    });
  }
  const bare = body.replace(/`[^`\n]*`/g, q => ' '.repeat(q.length));
  for (const m of bare.matchAll(/(?<![\w$.@/-])[a-z]{2,}[A-Z][a-z][\w$]*(?![\w$/-])/g))
    if (m[0].length >= 3) out.push({ name: m[0], at: m.index });
  // A bare call `name()`, `a.b()` or `name(k, uid)` is a name in any spelling: a renamed German
  // function such as ladeSets() would otherwise pass as prose. A single letter in the parentheses
  // is a plural, `item(s)`, not a call.
  const CALL = /(?<![\w$.@/-])((?:[A-Za-z_$][\w$]*\.)*)([A-Za-z_$][\w$]*)\((?:[\w$.]{2,}(?:, ?[\w$.]+)*)?\)/g;
  for (const m of bare.matchAll(CALL))
    for (const w of [...(m[1] ?? '').split('.'), m[2] ?? '']) if (w.length >= 3) out.push({ name: w, at: m.index });
  return out;
}

/** Lines of one file's comments that name something not in `known`.
 * @param {string} file @param {{ line: number, body: string }[]} comments @param {Set<string>} known */
function staleIn(file, comments, known) {
  const out = [];
  for (const c of comments) {
    const seen = new Set();
    for (const { name, at } of quotedNames(c.body)) {
      if (known.has(name) || FOREIGN.has(name) || seen.has(name)) continue;
      seen.add(name);
      out.push(`${file}:${c.line + c.body.slice(0, at).split('\n').length - 1}: \`${name}\` names nothing in the code`);
    }
  }
  return out;
}

/** @param {{ root?: string, checked?: string[], code?: string[], words?: string[], shell?: string[] }} [o]
 * @returns {string[]} one line per name that occurs nowhere as code */
function staleNames(o = {}) {
  const base = o.root ?? ROOT;
  const rel = (/** @type {string} */ p) => path.resolve(base, p);
  const checked = new Set((o.checked ?? CHECKED).flatMap(p => walk(rel(p), isScript)));
  /** @type {Set<string>} */
  const known = new Set();
  /** @type {Map<string, ReturnType<typeof scan>['comments']>} */
  const commentsOf = new Map();
  for (const f of new Set([...checked, ...(o.code ?? CODE).flatMap(p => walk(rel(p), isScript))])) {
    const s = scan(f);
    for (const n of s.names) known.add(n);
    if (checked.has(f)) commentsOf.set(path.relative(base, f), s.comments);
  }
  const wordFiles = [
    ...(o.words ?? WORDS).flatMap(p => walk(rel(p), x => /\.(?:sql|json)$/.test(x))),
    ...(o.shell ?? SHELL).flatMap(p => shellScripts(rel(p))),
  ];
  for (const f of wordFiles) for (const w of fs.readFileSync(f, 'utf8').match(/[A-Za-z_$][\w$]*/g) ?? []) known.add(w);
  return [...commentsOf].sort(([a], [b]) => a.localeCompare(b)).flatMap(([f, comments]) => staleIn(f, comments, known));
}

module.exports = { staleNames, quotedNames };

if (require.main === module) {
  const stale = staleNames();
  if (stale.length) {
    console.error(`Comments name symbols that do not exist (${stale.length}):\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
}
