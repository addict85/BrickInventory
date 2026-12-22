#!/usr/bin/env node
'use strict';

/**
 * Holds the table owner rule (scripts/checks/table-owners.js) on the SQL text, which dependency-cruiser cannot
 * see: a write to a foreign table always fails, a read of one only in the owner's readPort.ts or as a
 * listed exception. Every table of db/schema-snapshot.sql needs an owner. Part of `npm run deps`;
 * `node scripts/checks/check-table-owners.js <root>` checks another tree (test/fixtures/table-owners).
 */
const fs = require('node:fs');
const path = require('node:path');

const WRITE =
  /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?|ALTER\s+TABLE|LOCK(?:\s+TABLE)?|MERGE\s+INTO|COPY)\s+(?:ONLY\s+)?(?:public\.)?([a-z_][a-z0-9_]*)/g;
const READ = /\b(?:FROM|JOIN)\s+(?:ONLY\s+)?(?:public\.)?([a-z_][a-z0-9_]*)/g;
/** A write to a table named by a plain variable hides the table from this check. */
const DYNAMIC = /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE)\s+\$\{\s*[A-Za-z_$][\w$]*\s*\}(?!\.)/g;
/** After these a slash starts a regular expression, not a division. */
const BEFORE_REGEX = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case))\s*$/;

/** @typedef {{ text: string, line: number }} Literal */

/** Small lexer over TypeScript source: string and template literals with their line; comments and
 * regular expressions are skipped. In a template `${name}` stays visible, other substitutions become a gap. */
class Lexer {
  /** @param {string} src */
  constructor(src) {
    this.src = src;
    this.i = 0;
    this.line = 1;
    /** @type {Literal[]} */
    this.out = [];
  }

  /** @param {number} n */
  advance(n) {
    for (let k = 0; k < n; k++) if (this.src[this.i + k] === '\n') this.line++;
    this.i += n;
  }

  /** The index of the brace that closes a substitution opened just before `from`. @param {number} from */
  closingBrace(from) {
    let depth = 1;
    for (let k = from; k < this.src.length; k++) {
      const c = this.src[k];
      if (c === '{') depth++;
      else if (c === '}' && --depth === 0) return k;
      else if (c === '`' || c === "'" || c === '"') k = this.skipQuoted(k);
    }
    return this.src.length;
  }

  /** The index of the quote that closes the literal opened at `k`. @param {number} k */
  skipQuoted(k) {
    const quote = this.src[k];
    for (let j = k + 1; j < this.src.length; j++) {
      const c = this.src[j];
      if (c === '\\') j++;
      else if (c === quote) return j;
      else if (quote === '`' && c === '$' && this.src[j + 1] === '{') j = this.closingBrace(j + 2);
    }
    return this.src.length;
  }

  quoted() {
    const quote = this.src[this.i];
    const line = this.line;
    let text = '';
    this.advance(1);
    while (this.i < this.src.length && this.src[this.i] !== quote) {
      const escaped = this.src[this.i] === '\\';
      text += this.src[this.i + (escaped ? 1 : 0)] ?? '';
      this.advance(escaped ? 2 : 1);
    }
    this.advance(1);
    this.out.push({ text, line });
  }

  template() {
    const line = this.line;
    let text = '';
    this.advance(1);
    while (this.i < this.src.length && this.src[this.i] !== '`') {
      const c = this.src[this.i];
      if (c === '$' && this.src[this.i + 1] === '{') text += this.substitution();
      else {
        const escaped = c === '\\';
        text += this.src[this.i + (escaped ? 1 : 0)] ?? '';
        this.advance(escaped ? 2 : 1);
      }
    }
    this.advance(1);
    this.out.push({ text, line });
  }

  /** Literals inside a substitution count too (nested fragments). */
  substitution() {
    const close = this.closingBrace(this.i + 2);
    const expr = this.src.slice(this.i + 2, close);
    for (const inner of literals(expr)) this.out.push({ text: inner.text, line: this.line + inner.line - 1 });
    this.advance(close + 1 - this.i);
    return /^\s*[A-Za-z_$][\w$]*\s*$/.test(expr) ? `\${${expr.trim()}}` : '\u0000';
  }

  regex() {
    let inClass = false;
    this.advance(1);
    while (this.i < this.src.length && (this.src[this.i] !== '/' || inClass)) {
      const c = this.src[this.i];
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      this.advance(c === '\\' ? 2 : 1);
    }
    this.advance(1);
  }

  comment() {
    const block = this.src[this.i + 1] === '*';
    const end = block ? this.src.indexOf('*/', this.i + 2) + 2 : this.src.indexOf('\n', this.i);
    this.advance((end <= 1 ? this.src.length : end) - this.i);
  }

  run() {
    let prev = '';
    while (this.i < this.src.length) {
      const c = this.src[this.i] ?? '';
      if (this.skipped(c, prev)) {
        prev = 'x';
        continue;
      }
      if (!/\s/.test(c)) prev = (prev + c).slice(-8);
      this.advance(1);
    }
    return this.out;
  }

  /** Comments, strings, templates and regexes are read as a whole. @param {string} c @param {string} prev */
  skipped(c, prev) {
    const next = this.src[this.i + 1];
    if (c === '/' && (next === '/' || next === '*')) this.comment();
    else if (c === "'" || c === '"') this.quoted();
    else if (c === '`') this.template();
    else if (c === '/' && BEFORE_REGEX.test(prev)) this.regex();
    else return false;
    return true;
  }
}

/** @param {string} src @returns {Literal[]} */
const literals = src => new Lexer(src).run();

/** The owning area of a file: `src/<area>` or the top directory. @param {string} rel */
const areaOf = rel => {
  const parts = rel.split('/');
  return parts[0] === 'src' ? `src/${parts[1]}` : (parts[0] ?? '');
};

/** @param {string} root @param {string} dir @param {string[]} out */
function walk(root, dir, out) {
  const abs = path.join(root, dir);
  if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name !== 'migrations' && e.name !== 'node_modules') walk(root, rel, out);
    } else if (/\.ts$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(rel);
  }
  return out;
}

/** @typedef {{ file: string, tables: string[], reason: string }} Listed */
/** @typedef {{ OWNERS: Record<string, string[]>, READ_EXCEPTIONS: Listed[], READ_EXCEPTIONS_MAX: number, DYNAMIC_WRITES: Listed[], WRITE_EXCEPTIONS: Listed[], WRITE_EXCEPTIONS_MAX: number }} OwnerMap */

/** Exceptions within bounds; a dynamic write names only tables of its own area.
 * @param {OwnerMap} map @param {Map<string, string>} owner @param {string[]} findings */
function checkBounds(map, owner, findings) {
  if (map.READ_EXCEPTIONS.length > map.READ_EXCEPTIONS_MAX)
    findings.push(
      `scripts/checks/table-owners.js: ${map.READ_EXCEPTIONS.length} read exceptions, at most ${map.READ_EXCEPTIONS_MAX}: read through the owner's service or readPort.ts`,
    );
  if (
    map.WRITE_EXCEPTIONS.length > map.WRITE_EXCEPTIONS_MAX ||
    map.WRITE_EXCEPTIONS.some(e => !e.file.startsWith('db/'))
  )
    findings.push(`scripts/checks/table-owners.js: write exceptions only for db/, at most ${map.WRITE_EXCEPTIONS_MAX}`);
  for (const e of map.DYNAMIC_WRITES)
    for (const t of e.tables)
      if (owner.get(t) !== areaOf(e.file))
        findings.push(
          `scripts/checks/table-owners.js: ${e.file} may write ${t}, which ${owner.get(t) ?? 'nobody'} owns`,
        );
}

/** The map itself: one owner per table, every table of the schema owned, exceptions within bounds.
 * @param {string} root @param {OwnerMap} map @param {string[]} findings */
function checkMap(root, map, findings) {
  /** @type {Map<string, string>} */
  const owner = new Map();
  for (const [area, tables] of Object.entries(map.OWNERS))
    for (const t of tables) {
      if (owner.has(t)) findings.push(`scripts/checks/table-owners.js: ${t} has two owners`);
      owner.set(t, area);
    }
  const snapshot = fs.readFileSync(path.join(root, 'db', 'schema-snapshot.sql'), 'utf8');
  const tables = new Set([...snapshot.matchAll(/^CREATE TABLE (?:public\.)?([a-z_][a-z0-9_]*)/gm)].map(m => m[1]));
  for (const t of tables)
    if (t && !owner.has(t))
      findings.push(`db/schema-snapshot.sql: ${t} has no owner in scripts/checks/table-owners.js`);
  for (const t of owner.keys())
    if (!tables.has(t)) findings.push(`scripts/checks/table-owners.js: ${t} is no table of the schema`);
  checkBounds(map, owner, findings);
  return owner;
}

/** @param {Listed[]} list @param {string} file @param {string} table */
const listed = (list, file, table) => list.some(e => e.file === file && e.tables.includes(table));

/** The statements of one literal. @param {OwnerMap} map @param {Map<string, string>} owner
 * @param {string} rel @param {Literal} literal @param {Set<string>} used @param {string[]} findings */
function checkLiteral(map, owner, rel, { text, line }, used, findings) {
  const area = areaOf(rel);
  /** @param {RegExp} pattern @param {'write' | 'read'} kind @param {Listed[]} exceptions @param {string} says */
  const foreign = (pattern, kind, exceptions, says) => {
    for (const m of text.matchAll(pattern)) {
      const t = m[1] ?? '';
      const o = owner.get(t);
      if (!o || o === area) continue;
      if (listed(exceptions, rel, t)) used.add(`${kind} ${rel} ${t}`);
      else findings.push(`${rel}:${line}: ${kind === 'write' ? 'writes' : 'reads'} ${t}, which ${o} owns (${says})`);
    }
  };
  foreign(WRITE, 'write', map.WRITE_EXCEPTIONS, 'call its service');
  if (!/^src\/[^/]+\/readPort\.ts$/.test(rel)) foreign(READ, 'read', map.READ_EXCEPTIONS, 'its service or readPort.ts');
  for (const m of text.matchAll(DYNAMIC)) {
    if (map.DYNAMIC_WRITES.some(e => e.file === rel)) used.add(`dynamic ${rel}`);
    else findings.push(`${rel}:${line}: writes a table named by a variable (${m[0]}); list it in DYNAMIC_WRITES`);
  }
}

/** An exception that matches nothing any more goes: the lists only shrink.
 * @param {OwnerMap} map @param {Set<string>} used @param {string[]} findings */
function checkStale(map, used, findings) {
  for (const [kind, list] of /** @type {const} */ ([
    ['read', map.READ_EXCEPTIONS],
    ['write', map.WRITE_EXCEPTIONS],
  ]))
    for (const e of list)
      for (const t of e.tables)
        if (!used.has(`${kind} ${e.file} ${t}`))
          findings.push(`scripts/checks/table-owners.js: ${kind} exception ${e.file} ${t} matches nothing; remove it`);
  for (const e of map.DYNAMIC_WRITES)
    if (!used.has(`dynamic ${e.file}`))
      findings.push(`scripts/checks/table-owners.js: DYNAMIC_WRITES ${e.file} matches no write; remove it`);
}

/** @param {string} root @returns {string[]} the findings */
function check(root) {
  /** @type {OwnerMap} */
  const map = require(path.join(root, 'scripts', 'checks', 'table-owners.js'));
  /** @type {string[]} */
  const findings = [];
  const owner = checkMap(root, map, findings);
  /** @type {Set<string>} */
  const used = new Set();
  for (const rel of [...walk(root, 'src', []), ...walk(root, 'db', [])])
    for (const literal of literals(fs.readFileSync(path.join(root, rel), 'utf8')))
      checkLiteral(map, owner, rel, literal, used, findings);
  checkStale(map, used, findings);
  return findings;
}

if (require.main === module) {
  const root = path.resolve(process.argv[2] ?? path.join(__dirname, '..', '..'));
  const findings = check(root);
  if (findings.length) {
    process.stderr.write(`${findings.join('\n')}\n\n${findings.length} table owner violation(s)\n`);
    process.exit(1);
  }
  process.stdout.write('✔ every table is written by its owner and read through it\n');
}

module.exports = { check };
