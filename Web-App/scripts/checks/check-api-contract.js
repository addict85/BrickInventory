#!/usr/bin/env node
'use strict';

/**
 * API contract against a running server: every GET route of the contract
 * (src/contract/) without placeholders against its schema. The complete
 * check with inventory is in test/contract/contract-read-db.test.js; this script
 * is for a real inventory (after `npm run build`).
 */
const path = require('node:path');
const { CONTRACT } = require(path.join(__dirname, '..', '..', 'dist', 'src', 'contract', 'index.js'));

const BASE = process.env.BASE_URL || 'http://localhost:3000';
async function token() {
  if (process.env.TOKEN) return process.env.TOKEN;
  const { USERNAME, PASSWORD } = process.env;
  if (!USERNAME || !PASSWORD) {
    console.error('Please set TOKEN or USERNAME+PASSWORD.');
    process.exit(2);
  }
  const r = await fetch(`${BASE}/api/v2/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: USERNAME, password: PASSWORD, label: 'contract-check' }),
  });
  const j = await r.json();
  if (!j.success) {
    console.error('Anmeldung fehlgeschlagen:', j.error);
    process.exit(2);
  }
  return j.token;
}

/**
 * @param {string} path @param {{ response?: import('zod').ZodType }} r @param {string} t
 * @returns {Promise<string[]>}
 */
async function routeErrors(path, r, t) {
  try {
    const a = await fetch(BASE + path, { headers: { Authorization: `Bearer ${t}` } });
    if (!a.ok) return [`HTTP ${a.status}`];
    const result = r.response?.safeParse(await a.json());
    return result && !result.success ? result.error.issues.map(i => `$.${i.path.join('.')}: ${i.message}`) : [];
  } catch (e) {
    return [`Anfrage fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`];
  }
}

(async () => {
  const t = await token();
  /** @type {[string, { response?: import('zod').ZodType }][]} */
  const routes = Object.entries(CONTRACT).filter(([k, r]) => k.startsWith('GET ') && !k.includes(':') && r.response);
  let wrong = 0;
  for (const [key, r] of routes) {
    const error = await routeErrors(key.slice(4), r, t);
    if (error.length) {
      wrong++;
      console.error(`✗ ${key}`);
      [...new Set(error.map(f => f.replace(/\.\d+\./g, '.i.')))].slice(0, 10).forEach(f => {
        console.error(`    ${f}`);
      });
    } else console.log(`✓ ${key}`);
  }
  if (wrong) {
    console.error(`\n${wrong} von ${routes.length} Routen weichen vom Vertrag ab.`);
    process.exit(1);
  }
  console.log(`\nAlle ${routes.length} Routen halten ihren Vertrag.`);
})();
