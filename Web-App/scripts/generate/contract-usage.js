'use strict';
/**
 * Which client calls which contract route, read from the clients' code: the web UI's api()/apiRaw()/
 * apiData()/stream()/fetch() call sites and links (public/, views/), the Android app's route list
 * (app-api.json, each function checked to be called from Kotlin) and its own addresses. `npm run contract`
 * writes the result to shared/api-usage.json and fails when it disagrees with the routes' `clients`.
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseSync } = require('@swc/core');

const ROOT = path.join(__dirname, '..', '..');
const ANDROID = path.join(ROOT, '..', 'Android-App');
const SPEC = path.join(ANDROID, 'tools', 'contract', 'app-api.json');
const OUT_FILE = path.join(ROOT, '..', 'shared', 'api-usage.json');
const CLIENTS = /** @type {const} */ (['web', 'android']);
/** Calls whose arguments are (method, path): the UI's one way to the own API (generic/api.js). */
const METHOD_PATH_CALLS = new Set(['api', 'apiRaw', 'apiData']);
/** Calls that load their first argument with GET: an event stream, a new window. */
const GET_CALLS = new Set(['stream', 'EventSource', 'open']);

/** Addresses the server serves outside the contract (the image proxy, routes/imgProxy.ts; as in app-api.json). */
const OUTSIDE_CONTRACT = ['/v2/img-proxy'];

/** @typedef {{ lit: string } | { hole: true }} Token */
/** @typedef {{ method: string, path: string }} Op */
/** @typedef {{ methods: string[], methodArg: number, prefix: string }} Wrapper */

/** Vendored code and the build's output (bundles, chunks): only the sources say who calls what. */
const NOT_SOURCE = new Set(['vendor', 'chunks', 'build', 'node_modules']);

/** All source files below [dir] with [ext]. @returns {string[]} */
function filesBelow(/** @type {string} */ dir, /** @type {string} */ ext) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return NOT_SOURCE.has(e.name) ? [] : filesBelow(p, ext);
    return e.name.endsWith(ext) && !e.name.endsWith(`.bundle${ext}`) ? [p] : [];
  });
}

/** Contract operations as {method, path, parts}: path in the contract's `{name}` form. @param {any} doc */
function operations(doc) {
  return Object.entries(doc.paths).flatMap(([p, ops]) =>
    Object.keys(/** @type {object} */ (ops)).map(m => ({ method: m.toUpperCase(), path: p })),
  );
}

/** Route tokens: literal characters and whole `{name}` segments. @param {string} p */
function routeTokens(p) {
  /** @type {(string | null)[]} null is a placeholder */
  const out = [];
  for (const part of p.split(/(\{\w+\})/)) {
    if (/^\{\w+\}$/.test(part)) out.push(null);
    else out.push(...part);
  }
  return out;
}

/**
 * Whether a path written with holes (`${…}`) can be a request to route [r]. As in frontend-types/api.d.ts,
 * a hole only fills a placeholder or trails the whole path (a query or `scopeQuery()`); it never stands in for
 * a literal segment, so `/v2/sets/${sn}` is the set and not `/v2/sets/household-members`.
 * @param {Token[]} written @param {(string | null)[]} r
 */
function matches(written, r) {
  /** @type {(string | { hole: true })[]} */
  const w = written.flatMap(t => ('lit' in t ? /** @type {(string | { hole: true })[]} */ ([...t.lit]) : [t]));
  const memo = new Map();
  /** @param {number} i @param {number} j @param {boolean} inParam @returns {boolean} */
  const go = (i, j, inParam) => {
    const key = `${i},${j},${inParam}`;
    if (memo.has(key)) return memo.get(key);
    const ok = step(i, j);
    memo.set(key, ok);
    return ok;
  };
  /** @param {number} i @param {number} j @returns {boolean} */
  const step = (i, j) => {
    const c = w[i];
    if (j === r.length)
      return i === w.length || c === '?' || (typeof c === 'object' && w.slice(i).every(x => x !== '/'));
    // Inside a placeholder: characters and holes until the segment ends.
    if (r[j] === null) return i < w.length && c !== '/' && c !== '?' && (go(i + 1, j, true) || go(i + 1, j + 1, false));
    if (typeof c === 'object') return false;
    return i < w.length && c === r[j] && go(i + 1, j + 1, false);
  };
  return go(0, 0, false);
}

/** Per method the routes with the fewest placeholders: the server tries literal routes first
 * (src/contract/index.ts), so `/v2/sets/add-stream` is that route and not the set `add-stream`.
 * @template {{ method: string, path: string }} O @param {O[]} hits */
function mostSpecific(hits) {
  const open = (/** @type {O} */ o) => (o.path.match(/\{/g) ?? []).length;
  return hits.filter(o => !hits.some(x => x.method === o.method && open(x) < open(o)));
}

/** The written path from its first `/v2/` on (`/api` is the transport's), or null for other text. @param {Token[]} spelled */
function fromApi(spelled) {
  /** @type {Token[]} adjacent texts as one, so a prefix (`/v2` + `/share/open`) reads as the whole path */
  const tokens = [];
  for (const t of spelled) {
    const last = tokens[tokens.length - 1];
    if ('lit' in t && last && 'lit' in last) tokens[tokens.length - 1] = { lit: last.lit + t.lit };
    else tokens.push(t);
  }
  const at = tokens.findIndex(t => 'lit' in t && (t.lit.startsWith('/v2/') || t.lit.includes('/api/v2/')));
  if (at < 0) return null;
  const first = /** @type {{ lit: string }} */ (tokens[at]);
  const written = [{ lit: first.lit.slice(first.lit.indexOf('/v2/')) }, ...tokens.slice(at + 1)];
  const text = written.map(t => ('lit' in t ? t.lit : '')).join('');
  return OUTSIDE_CONTRACT.some(o => text.startsWith(o)) ? null : written;
}

/** A written path for a message. @param {Token[]} p */
const spelled = p => p.map(t => ('lit' in t ? t.lit : '${…}')).join('');

/** @typedef {{ type: string, span: { start: number, end: number }, [k: string]: any }} Node */

/** Literal text of a node, if it is one. @param {Node | undefined} n */
function literalText(n) {
  if (n?.type === 'StringLiteral') return /** @type {string} */ (n.value);
  if (n?.type === 'TemplateLiteral' && n.expressions.length === 0) return /** @type {string} */ (n.quasis[0].cooked);
  return null;
}

/** Name of a called function: `api(…)`, `x.api(…)`. @param {Node} c */
function calleeName(c) {
  const e = c.callee;
  if (e?.type === 'Identifier') return /** @type {string} */ (e.value);
  if (e?.type === 'MemberExpression' && e.property.type === 'Identifier')
    return /** @type {string} */ (e.property.value);
  return '';
}

const FUNCTIONS = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
  'MethodProperty',
  'ClassMethod',
]);
/** Parameter names of a function node. @param {Node} fn */
const paramNames = fn =>
  /** @type {any[]} */ (fn.params ?? fn.function?.params ?? [])
    .map(p => (p.type === 'Parameter' ? p.pat : p))
    .filter(p => p?.type === 'Identifier')
    .map(p => /** @type {string} */ (p.value));
/** Body of a function node. @param {Node} fn @returns {Node | undefined} */
const bodyOf = fn => fn.body ?? fn.function?.body;

/** The returned expressions of a function body, not of the functions inside it. @param {any} n @param {Node[]} found */
function returnsIn(n, found) {
  if (Array.isArray(n)) {
    for (const x of n) returnsIn(x, found);
    return found;
  }
  if (!n || typeof n !== 'object' || FUNCTIONS.has(n.type)) return found;
  if (n.type === 'ReturnStatement' && n.argument) found.push(n.argument);
  for (const [k, v] of Object.entries(n)) if (k !== 'span') returnsIn(v, found);
  return found;
}

/** One web source file: every route its calls and links reach, and the path texts nothing explains. */
class WebFile {
  /** @param {string} file @param {ReturnType<typeof operations>} ops */
  constructor(file, ops) {
    this.file = file;
    this.ops = ops;
    this.text = fs.readFileSync(file, 'utf8');
    // swc counts spans across calls; a leading `;` puts the module's start at offset 0 of the text.
    const ast = parseSync(`;${this.text}`, { syntax: 'ecmascript', target: 'es2022' });
    this.base = ast.span.start + 1;
    /** @type {Map<Node, Node>} */
    this.parents = new Map();
    /** @type {Map<string, { init: Node, scope: Node | undefined }[]>} const/let initializers by name and function */
    this.declared = new Map();
    /** @type {Map<string, Node[]>} returned expressions of named functions */
    this.returns = new Map();
    /** @type {Set<Node>} path texts some call or link accounts for */
    this.explained = new Set();
    /** @type {Map<string, string>} imported name → resolved file */
    this.imports = new Map();
    /** @type {Node[]} every node, in source order */
    this.nodes = [];
    /** @type {Op[]} */
    this.used = [];
    /** @type {string[]} */
    this.problems = [];
    this.walk(ast, null);
  }

  /** Parent links and the name tables. @param {any} n @param {Node | null} parent */
  walk(n, parent) {
    if (Array.isArray(n)) {
      for (const x of n) this.walk(x, parent);
      return;
    }
    if (!n || typeof n !== 'object') return;
    const me = typeof n.type === 'string' && n.span ? this.enter(n, parent) : parent;
    for (const [k, v] of Object.entries(n)) if (k !== 'span' && v && typeof v === 'object') this.walk(v, me);
  }

  /** @param {Node} n @param {Node | null} parent */
  enter(n, parent) {
    this.nodes.push(n);
    if (parent) this.parents.set(n, parent);
    if (n.type === 'VariableDeclarator') this.declare(n);
    else if (n.type === 'FunctionDeclaration' && n.identifier) this.addReturns(n.identifier.value, n);
    else if (n.type === 'ImportDeclaration') this.addImports(n);
    return n;
  }

  /** `const url = …` by name and function; a function value instead by what it returns. @param {Node} n */
  declare(n) {
    if (n.id.type !== 'Identifier' || !n.init) return;
    if (FUNCTIONS.has(n.init.type)) return this.addReturns(n.id.value, n.init);
    const list = this.declared.get(n.id.value) ?? [];
    list.push({ init: n.init, scope: this.enclosingFunction(n) });
    this.declared.set(n.id.value, list);
  }

  /** @param {Node} n */
  addImports(n) {
    if (!n.source.value.startsWith('.')) return;
    const from = path.resolve(path.dirname(this.file), n.source.value);
    for (const sp of n.specifiers) if (sp.type === 'ImportSpecifier') this.imports.set(sp.local.value, from);
  }

  /** The values a name can have where [at] reads it: the declarations of the nearest function that has one.
   * @param {string} name @param {Node} at */
  valuesOf(name, at) {
    const all = this.declared.get(name) ?? [];
    for (let fn = this.enclosingFunction(at); ; fn = fn && this.enclosingFunction(fn)) {
      const here = all.filter(d => d.scope === fn);
      if (here.length || !fn) return here.map(d => d.init);
    }
  }

  /** @param {string} name @param {Node} fn */
  addReturns(name, fn) {
    const body = bodyOf(fn);
    const block = body?.type === 'BlockStatement' || body?.type === 'FunctionBody';
    const found = !body ? [] : block ? returnsIn(body.stmts, []) : [body];
    this.returns.set(name, [...(this.returns.get(name) ?? []), ...found]);
  }

  /** @param {Node} n */
  line(n) {
    return this.text.slice(0, n.span.start - this.base).split('\n').length;
  }

  /** @param {Node} n @returns {Node | undefined} */
  enclosingFunction(n) {
    for (let p = this.parents.get(n); p; p = this.parents.get(p)) if (FUNCTIONS.has(p.type)) return p;
    return undefined;
  }

  /** @param {Node} fn */
  functionName(fn) {
    if (fn.identifier?.type === 'Identifier') return /** @type {string} */ (fn.identifier.value);
    const p = this.parents.get(fn);
    if (p?.type === 'VariableDeclarator' && p.id.type === 'Identifier') return /** @type {string} */ (p.id.value);
    if ((fn.type === 'MethodProperty' || fn.type === 'ClassMethod') && fn.key?.type === 'Identifier')
      return fn.key.value;
    return undefined;
  }

  /** What a variable was assigned or a local function returns. @param {any} e */
  sources(e) {
    if (e.type === 'Identifier') return { name: e.value, from: this.valuesOf(e.value, e) };
    if (e.type !== 'CallExpression') return { name: '', from: undefined };
    const name = calleeName(e);
    return { name, from: this.returns.get(name) };
  }

  /**
   * The ways an expression can spell a path, each as literal text and holes. Names and calls of this file
   * are followed to their values; anything else is a hole.
   * @param {Node} e @param {Set<string>} [seen] @returns {Token[][]}
   */
  spellings(e, seen = new Set()) {
    const text = literalText(e);
    if (text !== null) {
      this.explained.add(e);
      return [[{ lit: text }]];
    }
    if (e.type === 'ParenthesisExpression' || e.type === 'TsNonNullExpression')
      return this.spellings(e.expression, seen);
    if (e.type === 'TemplateLiteral') {
      this.explained.add(e);
      /** @type {Token[]} */
      const out = [{ lit: e.quasis[0].cooked }];
      for (const q of e.quasis.slice(1)) out.push({ hole: true }, { lit: q.cooked });
      return [out];
    }
    if (e.type === 'ConditionalExpression')
      return [...this.spellings(e.consequent, seen), ...this.spellings(e.alternate, seen)];
    if (e.type === 'BinaryExpression' && e.operator === '+') {
      const left = this.spellings(e.left, seen);
      const right = this.spellings(e.right, seen);
      return left.flatMap(l => right.map(r => [...l, ...r]));
    }
    const { name, from } = this.sources(e);
    if (from && !seen.has(name)) {
      const next = new Set(seen).add(name);
      const all = from.flatMap(x => this.spellings(x, next));
      if (all.some(s => fromApi(s))) return all;
    }
    return [[{ hole: true }]];
  }

  /** Methods an argument can carry: a literal, a const, or a parameter typed as a union of literals. @param {Node} e */
  methods(e) {
    const text = literalText(e);
    if (text !== null) return [text];
    if (e.type !== 'Identifier') return [];
    const init = this.valuesOf(e.value, e)
      .map(literalText)
      .filter(t => t !== null);
    if (init.length) return /** @type {string[]} */ (init);
    for (let fn = this.enclosingFunction(e); fn; fn = this.enclosingFunction(fn)) {
      if (!paramNames(fn).includes(e.value)) continue;
      // The JSDoc right before the function names the parameter's type: `@param {'PUT' | 'DELETE'} method`.
      const before = this.text.slice(0, fn.span.start - this.base);
      const doc = before.slice(before.lastIndexOf('/**'));
      const m = new RegExp(`@param\\s*\\{([^}]*)\\}\\s*\\[?${e.value}\\b`).exec(doc);
      return m ? [.../** @type {string} */ (m[1]).matchAll(/'([A-Z]+)'/g)].map(x => /** @type {string} */ (x[1])) : [];
    }
    return [];
  }

  /**
   * Routes the spellings reach with these methods (none known: whichever single method has the path); a
   * spelling that reaches no route is a stale path, one that reaches several methods needs api(method, …).
   * @param {Token[][]} spellings @param {string[]} methods @param {Node} at
   */
  reach(spellings, methods, at) {
    const known = methods.length ? methods : null;
    for (const s of spellings) {
      const p = fromApi(s);
      if (!p) continue;
      const hit = mostSpecific(
        this.ops.filter(
          o => (!known || known.includes(o.method)) && matches(p, routeTokens(o.path.replace(/^\/api/, ''))),
        ),
      );
      const hitMethods = [...new Set(hit.map(o => o.method))];
      if (hit.length && (known || hitMethods.length === 1)) {
        this.used.push(...hit);
        continue;
      }
      const why = hit.length
        ? `is ambiguous (${hitMethods.join(', ')}); call it through api(method, path)`
        : `matches no contract route${known ? ` for ${known.join('/')}` : ''}`;
      this.problems.push(`${path.relative(ROOT, this.file)}:${this.line(at)}: ${spelled(p)} ${why}`);
    }
  }

  /**
   * Functions that hand an argument to api() as the path (a wrapper such as uploadCsv): the method is fixed
   * or another argument, and the path may get a prefix (`/v2${path}`). Found in every file first, since the
   * path text stands where the wrapper is called.
   * @param {Map<string, Wrapper>} wrappers
   */
  findWrappers(wrappers) {
    for (const n of this.nodes) {
      const call = n.type === 'CallExpression' && METHOD_PATH_CALLS.has(calleeName(n)) && n.arguments.length > 1;
      const found = call ? this.wrapperOf(n) : null;
      if (found) wrappers.set(`${this.file}#${found.name}`, found.wrapper);
    }
    return this;
  }

  /** The wrapper an api() call inside a function makes of it, if its path is that function's argument.
   * @param {Node} call @returns {{ name: string, wrapper: Wrapper } | null} */
  wrapperOf(call) {
    const m = call.arguments[0].expression;
    const p = call.arguments[1].expression;
    const fn = this.enclosingFunction(call);
    const name = fn && this.functionName(fn);
    if (!fn || !name) return null;
    const params = paramNames(fn);
    const prefixed = p.type === 'TemplateLiteral' && p.expressions.length === 1 && p.quasis[1].cooked === '';
    const holder = prefixed ? p.expressions[0] : p.type === 'MemberExpression' ? p.object : p;
    if (holder?.type !== 'Identifier' || !params.includes(holder.value)) return null;
    const methodArg = m.type === 'Identifier' ? params.indexOf(m.value) : -1;
    const methods = methodArg >= 0 ? [] : this.methods(m);
    if (methodArg < 0 && !methods.length) return null;
    return { name, wrapper: { methods, methodArg, prefix: prefixed ? p.quasis[0].cooked : '' } };
  }

  /** This file's own wrapper of that name, else the one of the module it imports the name from.
   * @param {Map<string, Wrapper>} wrappers @param {string} name */
  wrapper(wrappers, name) {
    const own = wrappers.get(`${this.file}#${name}`);
    if (own || !name) return own;
    const from = this.imports.get(name);
    return from ? wrappers.get(`${from}#${name}`) : undefined;
  }

  /** @param {Node} n */
  compared(n) {
    const call = this.parents.get(n);
    return (
      call?.type === 'CallExpression' && ['startsWith', 'endsWith', 'includes', 'indexOf'].includes(calleeName(call))
    );
  }

  /** @param {Map<string, Wrapper>} wrappers */
  scan(wrappers) {
    for (const n of this.nodes) {
      if (n.type === 'CallExpression' || n.type === 'NewExpression') this.call(n, wrappers);
      else if (isAddressAssignment(n)) this.reach(this.spellings(n.right), ['GET'], n);
    }
    // Path texts no call accounts for (a table, a property): fine when exactly one method has that path.
    // A prefix compared with startsWith() is no request.
    for (const n of this.nodes)
      if ((n.type === 'StringLiteral' || n.type === 'TemplateLiteral') && !this.explained.has(n) && !this.compared(n))
        this.reach(this.spellings(n), [], n);
    return this;
  }

  /** @param {Node} n @param {Map<string, Wrapper>} wrappers */
  call(n, wrappers) {
    const name = calleeName(n);
    const args = /** @type {Node[]} */ ((n.arguments ?? []).map((/** @type {any} */ a) => a.expression));
    const [first, second] = args;
    if (!first) return;
    if (METHOD_PATH_CALLS.has(name) && second) return this.reach(this.spellings(second), this.methods(first), n);
    if (GET_CALLS.has(name)) return this.reach(this.spellings(first), ['GET'], n);
    if (name === 'fetch') return this.reach(this.spellings(first), [fetchMethod(second)], n);
    const w = this.wrapper(wrappers, name);
    if (!w) return;
    const given =
      w.methodArg >= 0 && args[w.methodArg] ? this.methods(/** @type {Node} */ (args[w.methodArg])) : w.methods;
    for (const lit of args.flatMap(a => pathTexts(a, w.prefix)))
      this.reach(
        this.spellings(lit).map(x => [{ lit: w.prefix }, ...x]),
        given,
        lit,
      );
  }
}

/** `a.href = …`, `img.src = …`: the browser loads the address with GET. @param {Node} n */
function isAddressAssignment(n) {
  return (
    n.type === 'AssignmentExpression' &&
    n.operator === '=' &&
    n.left.type === 'MemberExpression' &&
    n.left.property.type === 'Identifier' &&
    ['href', 'src'].includes(n.left.property.value)
  );
}

/** `fetch(url, { method: 'POST' })`; without it GET. @param {Node | undefined} init */
function fetchMethod(init) {
  const prop =
    init?.type === 'ObjectExpression'
      ? init.properties.find((/** @type {any} */ p) => p.type === 'KeyValueProperty' && p.key.value === 'method')
      : undefined;
  return literalText(prop?.value) ?? 'GET';
}

/**
 * Path texts inside an argument (also in an object literal); behind a prefix every text that starts with `/`.
 * @param {any} n @param {string} prefix @returns {Node[]}
 */
function pathTexts(n, prefix) {
  if (!n || typeof n !== 'object') return [];
  if (Array.isArray(n)) return n.flatMap(x => pathTexts(x, prefix));
  const head = literalText(n) ?? (n.type === 'TemplateLiteral' ? n.quasis[0].cooked : null);
  if (head !== null && (prefix ? head.startsWith('/') : head.includes('/v2'))) return [n];
  return Object.entries(n).flatMap(([k, v]) => (k === 'span' ? [] : pathTexts(v, prefix)));
}

/** Links in HTML (`href="/api/v2/…"`): a download is a GET. @param {string} file @param {ReturnType<typeof operations>} ops */
function htmlUse(file, ops) {
  const text = fs.readFileSync(file, 'utf8');
  /** @type {Op[]} */
  const used = [];
  /** @type {string[]} */
  const problems = [];
  for (const m of text.matchAll(/(?:href|src)="(\/api\/v2\/[^"]*)"/g)) {
    const p = /** @type {string} */ (m[1]).split('?')[0] ?? '';
    const hit = ops.filter(
      o => o.method === 'GET' && matches([{ lit: p.replace(/^\/api/, '') }], routeTokens(o.path.replace(/^\/api/, ''))),
    );
    if (hit.length) used.push(...hit);
    else problems.push(`${path.relative(ROOT, file)}: ${p} matches no contract route`);
  }
  return { used, problems };
}

/** The guest page's route table (scripts/generate/contract-guest-routes.js): data, not call sites. Its owner
 * column is what the owner's code calls anyway; the guest column is what guest-api.js loads with GET. */
const GUEST_TABLE = path.join(ROOT, 'public', 'js', 'generic', 'guest-routes.js');

/** The guest routes the table sends GETs to. @param {Op[]} ops */
function guestTableUse(ops) {
  /** @type {Op[]} */
  const used = [];
  /** @type {string[]} */
  const problems = [];
  if (!fs.existsSync(GUEST_TABLE)) return { used, problems };
  for (const m of fs.readFileSync(GUEST_TABLE, 'utf8').matchAll(/\[\s*'\/v2[^']*',\s*'(\/v2[^']*)'/g)) {
    const route = `/api${/** @type {string} */ (m[1]).replace(/:(\w+)/g, '{$1}')}`;
    const op = ops.find(o => o.method === 'GET' && o.path === route);
    if (op) used.push(op);
    else problems.push(`${path.relative(ROOT, GUEST_TABLE)}: GET ${route} matches no contract route`);
  }
  return { used, problems };
}

/** Every route the web UI reaches. @param {any} doc */
function webUsage(doc) {
  const ops = operations(doc);
  const { used, problems } = guestTableUse(ops);
  const files = filesBelow(path.join(ROOT, 'public'), '.js')
    .filter(f => f !== GUEST_TABLE)
    .map(f => new WebFile(f, ops));
  /** @type {Map<string, Wrapper>} */
  const wrappers = new Map();
  for (const w of files) w.findWrappers(wrappers);
  for (const w of files) {
    w.scan(wrappers);
    used.push(...w.used);
    problems.push(...w.problems);
  }
  for (const f of [
    ...filesBelow(path.join(ROOT, 'views'), '.html'),
    ...filesBelow(path.join(ROOT, 'public'), '.html'),
  ]) {
    const h = htmlUse(f, ops);
    used.push(...h.used);
    problems.push(...h.problems);
  }
  return { used, problems };
}

/** Kotlin source of the app outside the generated interfaces, for the "is it called" check.
 * By the generator's header, not the folder: hand-written helpers live next to the interfaces. */
function kotlinSource() {
  return filesBelow(ANDROID, '.kt')
    .filter(f => f.includes(`${path.sep}src${path.sep}main${path.sep}`) && !f.includes(`${path.sep}build${path.sep}`))
    .map(f => fs.readFileSync(f, 'utf8'))
    .filter(text => !text.includes('// GENERATED by Web-App/scripts/generate/contract-kotlin-api.js'))
    .join('\n');
}

/** Every route the Android app reaches: its route list and its own addresses, each one it really calls. @param {any} doc */
function androidUsage(doc) {
  const spec = JSON.parse(fs.readFileSync(SPEC, 'utf8'));
  const kotlin = kotlinSource();
  const ops = operations(doc);
  const uniform = (/** @type {string} */ p) => p.replace(/\{\w+\}/g, '{}');
  /** @param {string} route */
  const find = route => {
    const [method, p] = route.split(' ');
    return ops.find(o => o.method === method && uniform(o.path) === uniform(p ?? ''));
  };
  const fromList = listedFunctions(spec, kotlin, find);
  const fromAddresses = ownAddresses(spec, kotlin, find);
  return {
    used: [...fromList.used, ...fromAddresses.used],
    problems: [...fromList.problems, ...fromAddresses.problems],
  };
}

/** The route list's functions the Kotlin code calls; one it never calls is a dead entry.
 * @param {any} spec @param {string} kotlin @param {(route: string) => Op | undefined} find */
function listedFunctions(spec, kotlin, find) {
  /** @type {Op[]} */
  const used = [];
  /** @type {string[]} */
  const problems = [];
  for (const i of spec.interfaces)
    for (const fn of i.functions) {
      const op = find(fn.route);
      if (!new RegExp(`\\b${fn.name}\\s*\\(`).test(kotlin))
        problems.push(`app-api.json: ${i.name}.${fn.name} (${fn.route}) is never called from the app; drop it`);
      else if (op) used.push(op);
    }
  return { used, problems };
}

/** The addresses the app builds itself (ApiAddresses), each with the routes it names under `routes`.
 * @param {any} spec @param {string} kotlin @param {(route: string) => Op | undefined} find */
function ownAddresses(spec, kotlin, find) {
  /** @type {Op[]} */
  const used = [];
  /** @type {string[]} */
  const problems = [];
  const entries = Object.entries(spec.addresses ?? {}).filter(([name, a]) => name !== '_note' && !a.outsideContract);
  for (const [name, a] of entries) {
    if (!new RegExp(`ApiAddresses\\.${name}\\b`).test(kotlin))
      problems.push(`app-api.json: address ${name} is never used by the app; drop it`);
    else if (!a.routes?.length) problems.push(`app-api.json: address ${name} names no "routes" it serves`);
    for (const route of a.routes ?? []) {
      const op = find(route);
      if (op?.path.startsWith(`/${a.path}`)) used.push(op);
      else problems.push(`app-api.json: address ${name} serves ${route}, which is no contract route below /${a.path}`);
    }
  }
  return { used, problems };
}

/** @typedef {{ audience: string, clients: string[], used_by: string[], deprecated?: true, linked?: true }} Entry */

/**
 * The usage map and every disagreement with the contract's `clients` (x-clients in the OpenAPI document;
 * missing means both apps).
 * @param {any} doc
 */
function usage(doc) {
  const web = webUsage(doc);
  const android = androidUsage(doc);
  const problems = [...web.problems, ...android.problems];
  /** @type {Record<string, Entry>} */
  const routes = {};
  for (const o of operations(doc)) {
    const op = doc.paths[o.path][o.method.toLowerCase()];
    const key = `${o.method} ${o.path}`;
    const by = (/** @type {Op[]} */ list) => list.some(u => u.method === o.method && u.path === o.path);
    routes[key] = {
      audience: o.path.startsWith('/api/v2/share/') ? 'guest' : 'owner',
      clients: op['x-clients'] ?? [...CLIENTS],
      used_by: CLIENTS.filter(c => by(c === 'web' ? web.used : android.used)),
      ...(op.deprecated ? { deprecated: /** @type {true} */ (true) } : {}),
      ...(op['x-linked'] ? { linked: /** @type {true} */ (true) } : {}),
    };
    problems.push(...disagreements(key, routes[key], op.description));
  }
  return { routes, problems };
}

/** Where a route's callers and its declaration part. @param {string} key @param {Entry} r @param {string} [note] */
function disagreements(key, r, note) {
  /** @type {string[]} */
  const out = [];
  for (const c of r.used_by)
    if (r.deprecated) out.push(`${key}: deprecated (${note}), but ${c} still calls it`);
    else if (!r.clients.includes(c)) out.push(`${key}: called by ${c}, but its clients are [${r.clients.join(', ')}]`);
  // A deprecated route stays for released clients; a linked one is reached through an address in a response.
  if (r.deprecated || r.linked) return out;
  const hint = r.used_by.length ? `set clients to [${r.used_by.join(', ')}]` : 'mark it deprecated or name its clients';
  for (const c of r.clients)
    if (/** @type {readonly string[]} */ (CLIENTS).includes(c) && !r.used_by.includes(c))
      out.push(`${key}: declared for ${c}, but ${c} never calls it; ${hint}`);
  return out;
}

/** shared/api-usage.json: per route who it is for, who declares it and who calls it. @param {Record<string, Entry>} routes */
function asText(routes) {
  const count = (/** @type {(r: Entry) => boolean} */ f) => Object.values(routes).filter(f).length;
  const both = (/** @type {Entry} */ r) => r.used_by.length === 2;
  return `${JSON.stringify(
    {
      note: "Generated by npm run contract (Web-App/scripts/generate/contract-usage.js) from the clients' code; do not edit by hand.",
      summary: {
        routes: Object.keys(routes).length,
        both: count(both),
        web_only: count(r => r.used_by.length === 1 && r.used_by[0] === 'web'),
        android_only: count(r => r.used_by.length === 1 && r.used_by[0] === 'android'),
        neither: count(r => r.used_by.length === 0),
        deprecated: count(r => !!r.deprecated),
      },
      routes,
    },
    null,
    2,
  )}\n`;
}

module.exports = { OUT_FILE, usage, asText };

/** One read instead of exists-then-read, so nothing can change the file in between. @param {string} file */
function readOrNull(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return null;
    throw e;
  }
}

// `node scripts/generate/contract-usage.js [--check]`: the Android run checks the map without the rest of the
// chain, since a Kotlin change alone can make it stale; `npm run contract` writes it.
if (require.main === module) {
  const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'openapi-v2.json'), 'utf8'));
  const { routes, problems } = usage(doc);
  const text = asText(routes);
  const stale = readOrNull(OUT_FILE) !== text;
  if (problems.length) console.error(`routes and their clients disagree:\n  ${problems.join('\n  ')}`);
  if (stale && process.argv.includes('--check'))
    console.error('shared/api-usage.json is outdated, run `npm run contract`');
  else if (stale) fs.writeFileSync(OUT_FILE, text);
  if (problems.length || (stale && process.argv.includes('--check'))) process.exit(1);
}
