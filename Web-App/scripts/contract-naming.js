'use strict';

/**
 * Field names on the wire are snake_case (docs/architecture.md, "API-Vertrag"). scripts/contract.js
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

/** German in an enum value: the same stems as biome/german-names.grit, which cannot see the generated document. */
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

/**
 * Every property name in the document that is neither snake_case, deprecated nor in `allowed`,
 * with where it stands; plus allow-list entries that no longer occur.
 * @param {Record<string, any>} doc the OpenAPI document
 * @param {Record<string, string>} [allowed]
 * @returns {string[]}
 */
function namingViolations(doc, allowed = LEGACY, allowedValues = LEGACY_VALUES) {
  /** @type {Map<string, Set<string>>} */
  const wrong = new Map();
  /** @type {Map<string, Set<string>>} */
  const german = new Map();
  const seen = new Set();
  const seenValues = new Set();
  /** @param {Record<string, any>} properties @param {string} where */
  const check = (properties, where) => {
    for (const [name, field] of Object.entries(properties)) {
      if (name in allowed) seen.add(name);
      else if (!SNAKE.test(name) && !field?.deprecated) wrong.set(name, (wrong.get(name) ?? new Set()).add(where));
    }
  };
  /** @param {unknown} node @param {string} where */
  const walk = (node, where) => {
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'properties' && value && typeof value === 'object') check(value, where);
      if (key === 'enum' && Array.isArray(value))
        for (const v of value.filter(v => typeof v === 'string')) {
          if (v in allowedValues) seenValues.add(v);
          else if (GERMAN.test(v)) german.set(v, (german.get(v) ?? new Set()).add(where));
        }
      walk(value, where);
    }
  };
  for (const [route, ops] of Object.entries(doc.paths ?? {}))
    for (const [method, op] of Object.entries(ops)) walk(op, `${method.toUpperCase()} ${route}`);
  for (const [name, schema] of Object.entries(doc.components?.schemas ?? {})) walk(schema, name);
  return [
    ...[...wrong].map(([name, where]) => `${name} is not snake_case (${[...where].sort().join(', ')})`),
    ...[...german].map(([v, where]) => `enum value ${v} is German (${[...where].sort().join(', ')})`),
    ...Object.keys(allowed)
      .filter(name => !seen.has(name))
      .map(name => `${name} is allowed in scripts/contract-naming.js but no longer in the contract`),
    ...Object.keys(allowedValues)
      .filter(v => !seenValues.has(v))
      .map(v => `enum value ${v} is allowed in scripts/contract-naming.js but no longer in the contract`),
  ];
}

module.exports = { namingViolations, LEGACY, LEGACY_VALUES };
