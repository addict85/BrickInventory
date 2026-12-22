'use strict';

// One source file of the web app read as syntax: which paths its API calls, links and forms spell.
const fs = require('node:fs');
const path = require('node:path');

/** @typedef {{ type: string, span: { start: number, end: number }, [k: string]: any }} Node */
/** @typedef {import('./contract-usage-paths').Token} Token */
/** @typedef {import('./contract-usage-paths').Op} Op */
/** @typedef {import('./contract-usage-paths').Wrapper} Wrapper */

const ROOT = path.join(__dirname, '..', '..');
const { parseSync } = require('@swc/core');
const { routeTokens, matches, mostSpecific, spelled, fromApi } = require('./contract-usage-paths');

/** Calls whose arguments are (method, path): the UI's one way to the own API (generic/api.js). */
const METHOD_PATH_CALLS = new Set(['api', 'apiRaw', 'apiData']);

/** Calls that load their first argument with GET: an event stream, a new window. */
const GET_CALLS = new Set(['stream', 'EventSource', 'open']);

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
  /** @param {string} file @param {ReturnType<typeof import('./contract-usage-paths').operations>} ops */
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

module.exports = { WebFile };
