#!/usr/bin/env node
'use strict';

/**
 * The API description for the authenticated ZAP scan: docs/openapi-v2.json with the server's
 * address and without the operations that would end the scan's own sign-in. Call:
 * node .github/scripts/zap-openapi.js <in> <out> <base url>
 */
const fs = require('node:fs');

/** Logout and rotation retire the scan's token (a replayed old token even ends the whole
 * family), and deleting an app token could hit its own: after that every request would only
 * test the 401. The routes stay checked by the unauthenticated baseline and the test suite. */
const SKIPPED = [
  ['post', '/api/v2/auth/logout'],
  ['post', '/api/v2/auth/rotate-token'],
  ['delete', '/api/v2/settings/tokens/{tokenId}'],
];

function forScan(spec, base) {
  const paths = {};
  for (const [route, ops] of Object.entries(spec.paths ?? {})) {
    const kept = Object.fromEntries(
      Object.entries(ops).filter(([method]) => !SKIPPED.some(([m, r]) => m === method && r === route)),
    );
    if (Object.keys(kept).length) paths[route] = kept;
  }
  return { ...spec, servers: [{ url: base }], paths };
}

if (require.main === module) {
  const [input, output, base] = process.argv.slice(2);
  if (!input || !output || !base) {
    console.error('usage: zap-openapi.js <in> <out> <base url>');
    process.exit(2);
  }
  fs.writeFileSync(output, JSON.stringify(forScan(JSON.parse(fs.readFileSync(input, 'utf8')), base)));
}

module.exports = { forScan, SKIPPED };
