'use strict';

/**
 * Field names on the wire are snake_case (docs/architecture.md, "API contract"). scripts/generate/contract.js
 * runs this over docs/openapi-v2.json and fails on a deviation, so a new camelCase field cannot slip in.
 * Deprecated fields (`outdated()`) pass: they already carry their successor and fall with API version 3.
 * Enum values must not be German: a z.enum shows them here, a z.string() hides them.
 */

const SNAKE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;

/** Names that stay. Each must still occur: a stale entry would silently allow the name again. */
const LEGACY = {
  loggedIn: 'MeResponse: a required field of the released app (android-v2026.11.30)',
  mustChangePassword: 'LoginUser/MeResponse/PasskeyLogin: the released app decodes it',
  secondFactorRequired: 'LoginUser/MeResponse/PasskeyLogin: the released app reads it',
  emailChanged: 'ProfileSaved: the released app reads it',
  emailSent: 'ProfileSaved: the released app reads it',
  waitSeconds: 'BalanceReply: the released app reads it',
  firstRealIndex: 'PriceChartSeries: a required field of the released app',
  jobId: 'PdfJob: a required field of the released app',
  etaSeconds: 'PdfState: a required field of the released app, which shows it',
  missingImages: 'PdfState: a required field of the released app',
  newPassword: 'POST /api/v2/auth/change-password: the released app sends it',
  isWarning: 'ImportRow: stored in the results of finished imports (import status)',
  N: 'condition code of BrickLink (new), a foreign name',
  U: 'condition code of BrickLink (used), a foreign name',
};

/** German in an enum value: wire values reach released clients, so they stay checked here. */
const GERMAN = /[äöüß]|nicht_|unbekannt|auftrag|haushalt|kontingent|eingabe|sitzung|^teil|^figur|farbe|merkliste/i;

/** Enum values that stay. Each must still occur, as with LEGACY. */
const LEGACY_VALUES = {
  teil: 'TrashEntry/Restored type: stored in the trash and decoded by the released app (TrashViewModel)',
  figur: 'TrashEntry/Restored type: stored in the trash and decoded by the released app (TrashViewModel)',
  werkbank: 'design name: stored in the settings of existing accounts and shown as a proper name',
  farbfaecher: 'design name: stored in the settings of existing accounts and shown as a proper name',
  noppe: 'design name: stored in the settings of existing accounts and shown as a proper name',
  hochglanz: 'design name: stored in the settings of existing accounts and shown as a proper name',
};

/** Every node of the document with where it stands (route or schema name). @param {Record<string, any>} doc */
function* nodes(doc) {
  /** @type {[unknown, string][]} */
  const open = [];
  for (const [route, ops] of Object.entries(doc.paths ?? {}))
    for (const [method, op] of Object.entries(ops)) open.push([op, `${method.toUpperCase()} ${route}`]);
  for (const [name, schema] of Object.entries(doc.components?.schemas ?? {})) open.push([schema, name]);
  while (open.length) {
    const [node, where] = /** @type {[unknown, string]} */ (open.pop());
    if (!node || typeof node !== 'object') continue;
    yield { node: /** @type {Record<string, any>} */ (node), where };
    for (const value of Object.values(node)) open.push([value, where]);
  }
}

/** @param {unknown} list @returns {string[]} */
const stringValues = list => (Array.isArray(list) ? list.filter(v => typeof v === 'string') : []);
/** @param {Map<string, Set<string>>} m @param {string} key @param {string} where */
const note = (m, key, where) => m.set(key, (m.get(key) ?? new Set()).add(where));
/** @param {Map<string, Set<string>>} m @param {(key: string, where: string) => string} say */
const report = (m, say) => [...m].map(([key, where]) => say(key, [...where].sort().join(', ')));
/** @param {Record<string, string>} allowed @param {Set<string>} seen @param {string} what */
const stale = (allowed, seen, what) =>
  Object.keys(allowed)
    .filter(k => !seen.has(k))
    .map(k => `${what}${k} is allowed in scripts/generate/contract-naming.js but no longer in the contract`);

/**
 * An allowed name counts as still used; any other breaking the rule is noted where it occurs.
 * @param {string} name @param {boolean} allowed @param {boolean} breaks
 * @param {{ seen: Set<string>, wrong: Map<string, Set<string>>, where: string }} into
 */
function sortName(name, allowed, breaks, { seen, wrong, where }) {
  if (allowed) seen.add(name);
  else if (breaks) note(wrong, name, where);
}

/**
 * Every property name in the document that is neither snake_case, deprecated nor in `allowed`, every
 * German enum value not in `allowedValues`, with where it stands; plus allow-list entries that no longer occur.
 * @param {Record<string, any>} doc the OpenAPI document
 * @param {Record<string, string>} [allowed]
 * @param {Record<string, string>} [allowedValues]
 * @returns {string[]}
 */
function namingViolations(doc, allowed = LEGACY, allowedValues = LEGACY_VALUES) {
  /** @type {Map<string, Set<string>>} */
  const wrong = new Map();
  /** @type {Map<string, Set<string>>} */
  const german = new Map();
  const seen = new Set();
  const seenValues = new Set();
  for (const { node, where } of nodes(doc)) {
    for (const [name, field] of Object.entries(node.properties ?? {}))
      sortName(name, name in allowed, !SNAKE.test(name) && !field?.deprecated, { seen, wrong, where });
    for (const v of stringValues(node.enum))
      sortName(v, v in allowedValues, GERMAN.test(v), { seen: seenValues, wrong: german, where });
  }
  return [
    ...report(wrong, (name, where) => `${name} is not snake_case (${where})`),
    ...report(german, (v, where) => `enum value ${v} is German (${where})`),
    ...stale(allowed, seen, ''),
    ...stale(allowedValues, seenValues, 'enum value '),
  ];
}

module.exports = { namingViolations, LEGACY, LEGACY_VALUES };
