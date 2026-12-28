#!/usr/bin/env node
'use strict';

/**
 * A facade is what routes and higher areas see of an area; the wider it is, the less it
 * tells what the area is for. The limit leaves room, so that a sub-area is formed for a task of its own
 * and not for a number; from about 30 on the review asks. This counts the services
 * of each facade built in a src/<area>/**\/area.ts and fails above MAX_SERVICES; a wider area splits
 * into sub-areas with facades of their own (SUB_AREAS in layers.js). `npm run lint` runs it.
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseSync } = require('@swc/core');

const ROOT = path.join(__dirname, '..', '..');
const MAX_SERVICES = 45;

/** @param {any} node @returns {any} the expression without parentheses and type assertions */
function unwrap(node) {
  let n = node;
  while (n && ['ParenthesisExpression', 'TsAsExpression', 'TsSatisfiesExpression', 'TsConstAssertion'].includes(n.type))
    n = n.expression;
  return n;
}

/** @param {any} fn a function node @returns {any} the object literal it returns, if any */
function returnedObject(fn) {
  if (!fn) return null;
  const body = fn.body;
  if (!body) return null;
  if (!['BlockStatement', 'FunctionBody'].includes(body.type))
    return unwrap(body)?.type === 'ObjectExpression' ? unwrap(body) : null;
  const ret = body.stmts.find(/** @param {any} s */ s => s.type === 'ReturnStatement');
  const value = unwrap(ret?.argument);
  return value?.type === 'ObjectExpression' ? value : null;
}

/** Local functions by name, to follow `...group(k)` and `name: group(k)` into their object. @param {any} ast */
function localFunctions(ast) {
  /** @type {Map<string, any>} */
  const found = new Map();
  for (const item of ast.body) {
    const decl = item.type === 'ExportDeclaration' ? item.declaration : item;
    if (decl?.type === 'FunctionDeclaration') found.set(decl.identifier.value, decl);
    if (decl?.type === 'VariableDeclaration')
      for (const v of decl.declarations)
        if (
          v.id.type === 'Identifier' &&
          ['ArrowFunctionExpression', 'FunctionExpression'].includes(unwrap(v.init)?.type)
        )
          found.set(v.id.value, unwrap(v.init));
  }
  return found;
}

/** Namespace imports (`import * as m from './m'`) by local name → resolved file. @param {any} ast @param {string} file */
function namespaceImports(ast, file) {
  /** @type {Map<string, string>} */
  const found = new Map();
  for (const item of ast.body) {
    if (item.type !== 'ImportDeclaration') continue;
    const ns = item.specifiers.find(/** @param {any} s */ s => s.type === 'ImportNamespaceSpecifier');
    if (!ns) continue;
    const base = path.resolve(path.dirname(file), item.source.value);
    const target = [`${base}.ts`, path.join(base, 'index.ts')].find(f => fs.existsSync(f));
    if (target) found.set(ns.local.value, target);
  }
  return found;
}

/** Names one top-level export declares (values only). @param {any} item @returns {string[]} */
function declaredNames(item) {
  if (item.type === 'ExportNamedDeclaration' && !item.typeOnly)
    return item.specifiers
      .filter(/** @param {any} s */ s => !s.isTypeOnly)
      .map(/** @param {any} s */ s => (s.exported ?? s.orig).value);
  if (item.type !== 'ExportDeclaration') return [];
  const d = item.declaration;
  if (['FunctionDeclaration', 'TsDeclareFunction', 'ClassDeclaration'].includes(d.type)) return [d.identifier.value];
  if (d.type === 'VariableDeclaration') return d.declarations.map(/** @param {any} v */ v => v.id.value);
  return [];
}

/** The value exports of a module: what `bindAll(k, m)` without names binds. @param {string} file */
function valueExports(file) {
  const ast = parseSync(fs.readFileSync(file, 'utf8'), { syntax: 'typescript', target: 'es2022' });
  return new Set(ast.body.flatMap(declaredNames)).size;
}

/** Services a `...bindAll(k, m, [names])` spread adds: the names, or every value export of m. */
function boundCount(/** @type {any} */ value, /** @type {Map<string, string>} */ modules) {
  if (value?.type !== 'CallExpression' || value.callee.type !== 'Identifier') return null;
  const at = { bindAll: 1, bindAllWithContract: 2 }[/** @type {string} */ (value.callee.value)];
  if (at === undefined) return null;
  const list = unwrap(value.arguments[at + 1]?.expression);
  if (list?.type === 'ArrayExpression') return list.elements.length;
  const m = unwrap(value.arguments[at]?.expression);
  const file = m?.type === 'Identifier' ? modules.get(m.value) : undefined;
  if (!file) throw new Error(`bindAll over ${m?.value ?? '?'}: not a namespace import, list the names`);
  return valueExports(file);
}

/** A literal counts by its leaves, a local group by its returned object, unless it is already on the way.
 * @param {any} value @param {any} group @param {Set<any>} seen */
function nestedObject(value, group, seen) {
  if (value?.type === 'ObjectExpression') return value;
  return group && !seen.has(group) ? returnedObject(group) : null;
}

/** The local function a property value calls, whose returned object then counts.
 * @param {any} value @param {Map<string, any>} fns */
function calledFunction(value, fns) {
  if (value?.type !== 'CallExpression' || value.callee.type !== 'Identifier') return null;
  return fns.get(value.callee.value);
}

/** Leaf services of an object literal: nested literals and local groups count by their own leaves. */
function countLeaves(
  /** @type {any} */ obj,
  /** @type {Map<string, any>} */ fns,
  /** @type {Map<string, string>} */ modules,
  seen = new Set(),
) {
  let n = 0;
  for (const p of obj.properties) {
    const value = unwrap(p.type === 'SpreadElement' ? p.arguments : p.value);
    const bound = p.type === 'SpreadElement' ? boundCount(value, modules) : null;
    if (bound !== null) {
      n += bound;
      continue;
    }
    const group = calledFunction(value, fns);
    const inner = nestedObject(value, group, seen);
    if (inner) n += countLeaves(inner, fns, modules, new Set([...seen, group]));
    else if (p.type !== 'SpreadElement') n += 1;
  }
  return n;
}

/** The width of each facade in one file: the services callback of every build…Area() call, or the
 * `services` object of a factory that assembles its facade by hand (mail, externalSources).
 * @param {string} source @param {string} file */
function facadeWidths(source, file) {
  const ast = parseSync(source, { syntax: 'typescript', target: 'es2022' });
  const fns = localFunctions(ast);
  const modules = namespaceImports(ast, file);
  /** @type {number[]} */
  const widths = [];
  const visit = (/** @type {any} */ node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(visit);
    for (const obj of facadeObjects(node, fns)) widths.push(countLeaves(obj, fns, modules));
    for (const key of Object.keys(node)) if (key !== 'span') visit(node[key]);
  };
  visit(ast);
  return widths;
}

/** The facade literals a node builds, if it is a build…Area() call or a `services` object. */
function facadeObjects(/** @type {any} */ node, /** @type {Map<string, any>} */ fns) {
  if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.id.value === 'services') {
    const obj = unwrap(node.init);
    return obj?.type === 'ObjectExpression' ? [obj] : [];
  }
  const isBuild =
    node.type === 'CallExpression' && node.callee.type === 'Identifier' && /^build\w*Area$/.test(node.callee.value);
  if (!isBuild) return [];
  return node.arguments
    .map(
      /** @param {any} arg */ arg => {
        const e = unwrap(arg.expression);
        return returnedObject(e?.type === 'Identifier' ? fns.get(e.value) : e);
      },
    )
    .filter(/** @param {any} obj */ obj => obj?.properties.length);
}

/** @param {string} dir @returns {string[]} */
function areaFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return areaFiles(p);
    return e.name === 'area.ts' ? [p] : [];
  });
}

/** @param {Record<string, number[]>} widths per file @returns {string[]} */
function problems(widths) {
  const out = [];
  for (const [file, list] of Object.entries(widths)) {
    const widest = Math.max(0, ...list);
    if (widest > MAX_SERVICES)
      out.push(`${file}: a facade with ${widest} services, allowed ${MAX_SERVICES} — split it into sub-areas`);
  }
  return out;
}

{
  const src = path.join(ROOT, 'src');
  /** @type {Record<string, number[]>} */
  const widths = {};
  for (const abs of areaFiles(src)) {
    const rel = path.relative(ROOT, abs).split(path.sep).join('/');
    if (rel === 'src/infra/area.ts') continue;
    widths[rel] = facadeWidths(fs.readFileSync(abs, 'utf8'), abs);
  }
  const found = problems(widths);
  if (found.length) {
    console.error(`[facade-width] ${found.join('\n[facade-width] ')}`);
    process.exit(1);
  }
  const count = Object.values(widths).flat().length;
  console.log(`[facade-width] ${count} facades, none above ${MAX_SERVICES}`);
}
