'use strict';

// Kotlin types from JSON Schema: names, keywords, primitive and nested types, and which schemas each operation uses.

const KEYWORDS = new Set([
  'as',
  'break',
  'class',
  'continue',
  'do',
  'else',
  'false',
  'for',
  'fun',
  'if',
  'in',
  'interface',
  'is',
  'null',
  'object',
  'package',
  'return',
  'super',
  'this',
  'throw',
  'true',
  'try',
  'typealias',
  'typeof',
  'val',
  'var',
  'when',
  'while',
]);

/** A schema name as a Kotlin class name: word parts capitalized, without underscores. @param {string} n */
const className = n =>
  n
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(t => t.charAt(0).toUpperCase() + t.slice(1))
    .join('');

/** A JSON field name as a Kotlin property (snake_case → camelCase). @param {string} n */
function property(n) {
  const parts = n.split(/[^A-Za-z0-9]+/).filter(Boolean);
  let e = parts.map((t, i) => (i === 0 ? t.charAt(0).toLowerCase() : t.charAt(0).toUpperCase()) + t.slice(1)).join('');
  if (/^[0-9]/.test(e)) e = `n${e}`;
  return KEYWORDS.has(e) ? `\`${e}\`` : e;
}

/** An enumeration value as a constant. @param {string} w */
const constant = w => {
  const k = w
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
  return /^[0-9]/.test(k) ? `V_${k}` : k || 'EMPTY';
};

/**
 * @typedef {{ form: 'primitive', name: string } | { form: 'list', element: Typ } | { form: 'map', value: Typ }
 *   | { form: 'class', name: string }} TypeKind
 * @typedef {TypeKind & { nullable: boolean }} Typ
 * @typedef {{ json: string, ktType: Typ, required: boolean, deprecated?: string | undefined }} Field
 * @typedef {{ name: string, fields: Field[], enumValues?: string[], isRequest: boolean, sources: string[], tags: Set<string> }} Form
 */

/** @param {string} name @returns {Typ} */
const primitive = (name, nullable = false) => ({ form: 'primitive', name, nullable });

/** anyOf/oneOf and type lists: one type besides null stays that type (nullable), more become JsonElement.
 * @param {any[]} withoutNull @param {boolean} nullable @param {(s: any) => Typ} typeOf @returns {Typ} */
function oneOrJson(withoutNull, nullable, typeOf) {
  if (withoutNull.length !== 1) return primitive('JsonElement', nullable);
  const t = typeOf(withoutNull[0]);
  return { ...t, nullable: nullable || t.nullable };
}

/** @param {any} s @param {string} suggestion @param {(name: string, s: any) => void} beside @returns {Typ} */
function objectType(s, suggestion, beside) {
  if (s.properties && Object.keys(s.properties).length) {
    beside(suggestion, s);
    return { form: 'class', name: suggestion, nullable: false };
  }
  const value = s.additionalProperties;
  if (value && typeof value === 'object' && Object.keys(value).length) {
    const w = type(value, `${suggestion}Value`, beside);
    if (!(w.form === 'primitive' && w.name === 'JsonElement')) return { form: 'map', value: w, nullable: false };
  }
  return primitive('JsonObject');
}

/** The single type keeps the nullability of the list, not its own.
 * @param {any} s @param {string} suggestion @param {(name: string, s: any) => void} beside @returns {Typ} */
function typeList(s, suggestion, beside) {
  const withoutNull = s.type.filter((/** @type {string} */ t) => t !== 'null');
  const nullable = withoutNull.length < s.type.length;
  if (withoutNull.length === 1) return { ...type({ ...s, type: withoutNull[0] }, suggestion, beside), nullable };
  return primitive('JsonElement', nullable);
}

/** The type of a schema; nested objects become a shape of their own [beside], raw name `<Parent><Field>` or `…Entry`.
 * @param {any} s @param {string} suggestion @param {(name: string, s: any) => void} beside @returns {Typ} */
function type(s, suggestion, beside) {
  if (!s || typeof s !== 'object' || Object.keys(s).length === 0) return primitive('JsonElement', true);
  if (s.$ref)
    return {
      form: 'class',
      name: className(s.$ref.split('/').pop()),
      nullable: false,
    };
  if (s.const !== undefined) return primitive(baseType(typeof s.const === 'number' ? 'number' : typeof s.const));
  if (s.enum)
    return primitive(s.enum.every((/** @type {unknown} */ e) => typeof e === 'string') ? 'String' : 'JsonElement');
  const branches = s.anyOf || s.oneOf;
  if (branches) {
    const withoutNull = branches.filter((/** @type {any} */ branch) => branch.type !== 'null');
    return oneOrJson(withoutNull, withoutNull.length < branches.length, branch => type(branch, suggestion, beside));
  }
  if (Array.isArray(s.type)) return typeList(s, suggestion, beside);
  if (s.type === 'array')
    return {
      form: 'list',
      element: type(s.items, `${suggestion}Entry`, beside),
      nullable: false,
    };
  if (s.type === 'object') return objectType(s, suggestion, beside);
  // Whole numbers are counters, identifiers and quantities: Int as in the views.
  if (s.type === 'integer') return primitive('Int');
  return primitive(baseType(s.type));
}

/** @param {string} t */
function baseType(t) {
  return (
    {
      string: 'String',
      number: 'Double',
      boolean: 'Boolean',
      null: 'JsonElement',
    }[t] ?? 'JsonElement'
  );
}

/** @param {Typ} t @returns {string} */
function kotlin(t) {
  const n = t.nullable ? '?' : '';
  if (t.form === 'list') return `List<${kotlin(t.element)}>${n}`;
  if (t.form === 'map') return `Map<String, ${kotlin(t.value)}>${n}`;
  return `${t.name}${n}`;
}

/** Component schema names a value refers to, at any depth. @param {any} v @param {Set<string>} into */
function refs(v, into) {
  if (Array.isArray(v)) for (const x of v) refs(x, into);
  else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      if (k === '$ref' && typeof x === 'string') into.add(x.split('/').pop() ?? '');
      else refs(x, into);
    }
  return into;
}

/** The tags of the operations that use each component schema, also through other schemas. @param {any} doc @returns {Map<string, Set<string>>} */
function schemaTags(doc) {
  const schemas = doc.components?.schemas ?? {};
  /** @type {Map<string, Set<string>>} */
  const tags = new Map(Object.keys(schemas).map(n => [n, new Set()]));
  for (const op of Object.values(doc.paths ?? {}).flatMap(p => Object.values(p ?? {})))
    for (const n of reachable(op, schemas)) for (const t of op?.tags ?? []) tags.get(n)?.add(t);
  return tags;
}

/** Every schema an operation uses, directly or through other schemas. @param {any} op @param {Record<string, any>} schemas */
function reachable(op, schemas) {
  const open = [...refs(op, new Set())];
  const seen = new Set(open);
  /** @type {string[]} */
  const order = [];
  for (let n = open.pop(); n !== undefined; n = open.pop()) {
    order.push(n);
    for (const m of refs(schemas[n], new Set()))
      if (!seen.has(m)) {
        seen.add(m);
        open.push(m);
      }
  }
  return order;
}

module.exports = { className, property, constant, primitive, type, kotlin, schemaTags };
