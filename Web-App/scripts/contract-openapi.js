#!/usr/bin/env node
'use strict';

/**
 * How docs/openapi-v2.json is written from the contract in src/contract/; scripts/contract.js
 * writes it (npm run contract) and test/contract-openapi.test.js compares with the same text.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const OUT_FILE_V2 = path.join(ROOT, 'docs', 'openapi-v2.json');

/** The text as it should stand in the file. @param {Record<string, unknown>} doc */
const asText = doc => JSON.stringify(doc, null, 2) + '\n';

module.exports = { OUT_FILE_V2, asText };
