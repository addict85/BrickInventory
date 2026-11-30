/**
 * docs/architecture.md describes the layers that .dependency-cruiser.cjs enforces: the ranking table
 * equals LEVELS, and every name in backticks exists (a dotted name only as a whole).
 *
 * Counter-checks: `src/mail` and `src/settings` swapped in the table → “… names the order …” red;
 * `k.config` back to `k.konfig` → “… names only what exists” red ['k.konfig'] (30.11.2026).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const { LEVELS } = require('../scripts/layers');

/** Source text without comments, line by line: a regex would take the /* in '/data/x/*' for a comment. */
function withoutComments(s) {
  const lines = [];
  let inBlock = false;
  for (const z of String(s).split('\n')) {
    const t = z.trim();
    if (inBlock) {
      lines.push('');
      if (t.endsWith('*/')) inBlock = false;
      continue;
    }
    if (t.startsWith('/*')) {
      lines.push('');
      if (!t.includes('*/')) inBlock = true;
      continue;
    }
    lines.push(t.startsWith('//') || t.startsWith('*') ? '' : z);
  }
  return lines.join('\n');
}

test('docs/architecture.md names the order of the areas like LEVELS', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'architecture.md'), 'utf8');
  const table = doc.slice(doc.indexOf('## Rangfolge der Bereiche'), doc.indexOf('## API-Vertrag'));
  const levels = [...table.matchAll(/^\| (\d+) \| (.+) \|$/gm)].map(m =>
    [...m[2].matchAll(/`([^`]+)`/g)].map(b => b[1]),
  );
  assert.ok(levels.length > 5, 'The ranking table cannot be found');
  assert.deepEqual(levels, LEVELS);
});

/** Every file below `dir` (relative to ROOT), without products and dependencies. */
function filesBelow(dir) {
  const full = path.join(ROOT, dir);
  if (!fs.existsSync(full)) return [];
  if (fs.statSync(full).isFile()) return [dir];
  return fs
    .readdirSync(full, { withFileTypes: true })
    .flatMap(e =>
      ['node_modules', 'dist', 'data', 'coverage', 'locales'].includes(e.name)
        ? []
        : e.isDirectory()
          ? filesBelow(path.posix.join(dir, e.name))
          : [path.posix.join(dir, e.name)],
    );
}

/** `<bereich>` and `*` stand for one segment; without an extension also .ts/.js. */
function pathExists(p) {
  const segment = s => new RegExp(`^${s.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/<[^>]+>|\*/g, '[^/]+')}$`);
  const from = base => {
    let candidates = [base];
    for (const part of p.replace(/\/$/, '').split('/')) {
      candidates = candidates.flatMap(k => {
        if (!fs.existsSync(k) || !fs.statSync(k).isDirectory()) return [];
        if (!/<|\*/.test(part)) return fs.existsSync(path.join(k, part)) ? [path.join(k, part)] : [];
        return fs
          .readdirSync(k)
          .filter(n => segment(part).test(n))
          .map(n => path.join(k, n));
      });
    }
    return candidates.length > 0;
  };
  return [p, `${p}.ts`, `${p}.js`].some(x => {
    const prior = p;
    p = x;
    const exists = from(ROOT) || from(path.join(ROOT, '..'));
    p = prior;
    return exists;
  });
}

test('docs/architecture.md names only what exists', () => {
  // Counter-checks: `fehlerAntwort` back in the chapter “Fehler” → red ['fehlerAntwort'];
  // `state.js` renamed to `00-staat.js` → red; `k.config` back to `k.konfig` → red ['k.konfig']
  // (word by word it had passed, since `konfig` survived in a test string).
  require('./helpers/bundle').placeBundleSafe(); // the chapter “Oberfläche” names the bundle, a product
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'architecture.md'), 'utf8').replace(/```[\s\S]*?```/g, '');
  const spans = [...doc.matchAll(/`([^`\n]+)`/g)].map(m => m[1]);
  const files = [
    ...['src', 'db', 'routes', 'startup', 'jobs', 'clients', 'scripts', 'test', 'public', 'biome', 'types'].flatMap(
      filesBelow,
    ),
    ...[
      'frontend-types',
      'postgres',
      'server.ts',
      'package.json',
      'Caddyfile',
      'compose.yaml',
      'biome.json',
      '.dependency-cruiser.cjs',
    ].flatMap(filesBelow),
  ];
  // Without comments: a German name that only survives in a comment does not count as code.
  const code = files
    .filter(d => /\.(ts|js|sql|grit|json|sh|yaml)$|Caddyfile$/.test(d))
    .map(d => withoutComments(fs.readFileSync(path.join(ROOT, d), 'utf8')).replace(/^\s*(--|#).*$/gm, ''))
    .join('\n');
  const words = new Set(code.match(/[A-Za-z_$][\w$]*/g));
  const names = new Set(files.map(d => path.posix.basename(d)));
  const upper = new Set([...fs.readdirSync(ROOT), ...fs.readdirSync(path.join(ROOT, '..'))]);
  // Spelling conventions, not names; `createX` stands for createVouchers, createRebrickable …
  const CONVENTIONS = new Set(['snake_case', 'camelCase']);
  const present = w =>
    words.has(w) ||
    CONVENTIONS.has(w) ||
    (/[a-z]X[A-Z]|[a-z]X$/.test(w) && [...words].some(v => new RegExp(`^${w.replace('X', '[A-Z]\\w*')}$`).test(v)));
  // A dotted name counts only as a whole: `k.config` must be written so in the code. Word by word,
  // `k.konfig` passed as long as any `konfig` survived somewhere.
  const DOTTED = /[A-Za-z_$][\w$]*(?:\([^()]*\))?(?:\??\.[A-Za-z_$][\w$]*(?:\([^()]*\))?)+/g;
  const chainInCode = chain => {
    const parts = chain.split(/\??\./).map(p => p.replace(/\(.*\)$/, ''));
    const call = '(?:\\([^()]*\\))?';
    return new RegExp(
      `(?<![\\w$])${parts.map(p => p.replace(/\$/g, '\\$')).join(`${call}\\s*\\??\\.\\s*`)}(?![\\w$])`,
    ).test(code);
  };
  const missing = [];
  for (const s of spans) {
    if (/^\/[\w/:-]*$/.test(s)) {
      if (![`'${s}`, `/api/v2${s}`, ` ${s}`].some(x => code.includes(x))) missing.push(s);
    } else if (
      /^[\w-]+\.(ts|js|json|md|sql|html|grit|sh|yaml|txt)$/.test(s) ||
      (/^[\w.<>*-]+\/[\w./<>*-]*$/.test(s) && (upper.has(s.split('/')[0]) || /^[<*]/.test(s)))
    ) {
      if (s.includes('/') ? !pathExists(s) : !names.has(s)) missing.push(s);
    } else {
      for (const chain of s.match(DOTTED) ?? []) if (!chainInCode(chain)) missing.push(chain);
      for (const w of s.replace(DOTTED, ' ').match(/[A-Za-z_$][\w$]*/g) ?? []) if (!present(w)) missing.push(w);
    }
  }
  assert.ok(spans.length > 300, `only ${spans.length} names in backticks — does the search still match?`);
  assert.ok(
    names.has('jobWorker.ts') && words.has('buildServices') && chainInCode('k.transact'),
    'Self-proof: files and code found',
  );
  assert.deepEqual([...new Set(missing)], [], 'named in docs/architecture.md, not present in the code');
});
