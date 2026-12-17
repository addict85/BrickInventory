#!/usr/bin/env node
'use strict';

/**
 * docs/SICHERHEIT.md names deadlines and budgets that live in code; operators and reviewers rely on
 * them. Every number there marked `<!-- = NAME -->` must equal the value the code defines, and every
 * name below must be marked at least once, so a changed default cannot leave the threat model behind.
 * `npm run lint` runs it.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const DOC = path.join(ROOT, '..', 'docs', 'SICHERHEIT.md');

/** Where each value is defined, and the pattern that captures it.
 * @type {Record<string, [string, RegExp]>} */
const SOURCES = {
  TOKEN_MAX_DAYS: ['src/infra/config.ts', /int\('TOKEN_MAX_DAYS',\s*(\d+)/],
  TOKEN_IDLE_DAYS: ['src/infra/config.ts', /int\('TOKEN_IDLE_DAYS',\s*(\d+)/],
  BUDGET: ['src/http/apiThrottle.ts', /export const BUDGET = (\d+);/],
  JOB_BUDGET: ['src/http/apiThrottle.ts', /export const JOB_BUDGET = (\d+);/],
  LOCK_DAYS: ['src/account/accountLock.ts', /const LOCK_DAYS = (\d+);/],
  USED_LINK_DAYS: ['src/throttle/repository/attempts.ts', /const USED_LINK_DAYS = (\d+);/],
  GUEST_BUDGET: ['src/shares/guestBudget.ts', /export const GUEST_BUDGET = (\d+);/],
  GUEST_FINANCES_BUDGET: ['src/shares/guestBudget.ts', /export const GUEST_FINANCES_BUDGET = (\d+);/],
  NAME_TAKEN_MAILS_PER_HOUR: [
    'src/account/registration/registrationFlow.ts',
    /const NAME_TAKEN_MAILS_PER_HOUR = (\d+);/,
  ],
};

/** @type {string[]} */
const errors = [];
/** @type {Record<string, string>} */
const values = {};
for (const [name, [file, pattern]] of Object.entries(SOURCES)) {
  const m = pattern.exec(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  if (m?.[1]) values[name] = m[1];
  else errors.push(`${name}: not found in ${file} (pattern ${pattern})`);
}

const doc = fs.readFileSync(DOC, 'utf8');
const seen = new Set();
for (const m of doc.matchAll(/(\d[\d']*)\s*<!-- = (\w+) -->/g)) {
  const [, number = '', name = ''] = m;
  const line = doc.slice(0, m.index).split('\n').length;
  seen.add(name);
  if (!(name in SOURCES)) errors.push(`SICHERHEIT.md:${line}: unknown marker ${name}`);
  else if (values[name] !== undefined && number.replace(/'/g, '') !== values[name])
    errors.push(`SICHERHEIT.md:${line}: ${name} says ${number}, the code ${values[name]}`);
}
for (const name of Object.keys(SOURCES))
  if (!seen.has(name)) errors.push(`SICHERHEIT.md: ${name} is not marked anywhere (<!-- = ${name} -->)`);

if (errors.length) {
  console.error(`[security-doc] ${errors.length} deviation(s):\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
console.log(`[security-doc] ${seen.size} values agree with the code`);
