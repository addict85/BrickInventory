'use strict';

/**
 * "Contract first" ends where a field is `z.unknown()`: OpenAPI writes `{}`, TypeScript gets `unknown`,
 * Kotlin a `JsonElement`, and the response check in the tests sees nothing below it. scripts/generate/contract.js
 * runs this over docs/openapi-v2.json and fails on every opaque field that is not listed here.
 */

/** Opaque on purpose, keyed `<route or schema> <path>`; `*` as route stands for every route. Each must
 * still occur, as in contract-naming.js. */
const ALLOWED = {
  '* requestBody.passkey.*': 'WebAuthn assertion as step-up proof, checked by @simplewebauthn/server',
  'NewShare passkey.*': 'WebAuthn assertion as step-up proof in a named input, checked by @simplewebauthn/server',
  'POST /api/v2/auth/passkey/register requestBody.response.*':
    'WebAuthn attestation, checked by @simplewebauthn/server',
  'POST /api/v2/auth/passkey/login requestBody.response.*': 'WebAuthn assertion, checked by @simplewebauthn/server',
  'PasskeyOptions options.*': 'WebAuthn options: the browser API defines them, the server passes them through',
  'Diagnose *': 'diagnostics an admin reads raw; no client renders their fields',
  'ImportRow vars.*': 'placeholder values of a message text, interpolated by key in every client',
  'POST /api/v2/outbox/batch requestBody.items.body.*':
    "the body of the route the item names, checked against that route's own input schema (routes/api/outbox.ts)",
  'OutboxBatchResponse results.body':
    "the answer of the route the item names (its response or ErrorBody), read with that route's own types",
};

/** The allow-list entry that covers a place, if any. @param {string} place @param {Record<string, string>} allowed */
const coveredBy = (place, allowed) =>
  place in allowed ? place : Object.keys(allowed).find(k => k.startsWith('* ') && place.endsWith(k.slice(1)));

/** Keys that say what a schema holds; a node with none of them accepts anything. */
const SHAPE = ['type', '$ref', 'anyOf', 'oneOf', 'allOf', 'enum', 'const', 'properties', 'items', 'not'];
/** @param {unknown} s */
const opaque = s => !!s && typeof s === 'object' && !Array.isArray(s) && !SHAPE.some(k => k in s);

/**
 * A loose object carries `additionalProperties: {}` beside its fields; only a bare record is opaque.
 * @param {any} node @returns {string[]}
 */
function opaqueParts(node) {
  return [
    ...(opaque(node.items) ? ['[]'] : []),
    ...(!node.properties && opaque(node.additionalProperties) ? ['*'] : []),
  ];
}

/**
 * Every opaque place in the document as `<route or schema> <path>`.
 * @param {Record<string, any>} doc the OpenAPI document
 * @returns {Set<string>}
 */
function opaquePlaces(doc) {
  /** @type {Set<string>} */
  const found = new Set();
  /** @param {any} node @param {string} where @param {string} at */
  const walk = (node, where, at) => {
    if (!node || typeof node !== 'object') return;
    const join = (/** @type {string} */ k) => (at ? `${at}.${k}` : k);
    for (const [name, field] of Object.entries(node.properties ?? {})) {
      if (opaque(field)) found.add(`${where} ${join(name)}`);
      else walk(field, where, join(name));
    }
    for (const place of opaqueParts(node)) found.add(`${where} ${join(place)}`);
    for (const [key, value] of Object.entries(node)) if (key !== 'properties') walk(value, where, at);
  };
  for (const [route, ops] of Object.entries(doc.paths ?? {}))
    for (const [method, op] of Object.entries(ops)) {
      const where = `${method.toUpperCase()} ${route}`;
      walk(op.requestBody?.content?.['application/json']?.schema, where, 'requestBody');
      walk(op.responses, where, '');
    }
  for (const [name, schema] of Object.entries(doc.components?.schemas ?? {})) walk(schema, name, '');
  return found;
}

/**
 * Opaque places not allowed, plus allow-list entries that no longer occur.
 * @param {Record<string, any>} doc @param {Record<string, string>} [allowed]
 * @returns {string[]}
 */
function opaqueViolations(doc, allowed = ALLOWED) {
  const used = new Set();
  const wrong = [];
  for (const place of opaquePlaces(doc)) {
    const entry = coveredBy(place, allowed);
    if (entry) used.add(entry);
    else wrong.push(`${place} accepts anything (z.unknown()): give it a schema`);
  }
  return [
    ...wrong,
    ...Object.keys(allowed)
      .filter(p => !used.has(p))
      .map(p => `${p} is allowed in scripts/generate/contract-opaque.js but no longer opaque`),
  ];
}

module.exports = { opaqueViolations, opaquePlaces, ALLOWED };
