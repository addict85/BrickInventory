#!/usr/bin/env node
'use strict';

/**
 * Writes `.br` and `.gz` beside every text file in the web root dist/public from 1 KB, after the frontend build: the
 * server then sends them as they are (src/http/precompressed.ts) instead of compressing every
 * request again. Brotli at its highest level costs seconds here once, not on every request.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const WEB = path.join(__dirname, '..', 'dist', 'public');
/** The same lower bound as the compression middleware: below it the headers outweigh the saving. */
const MIN_BYTES = 1024;
const TYPES = new Set(['.js', '.mjs', '.css', '.svg', '.json', '.webmanifest', '.txt', '.map']);

/** @param {string} dir @returns {string[]} */
function textFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return textFiles(p);
    return e.isFile() && TYPES.has(path.extname(e.name)) ? [p] : [];
  });
}

/** Replaces the compressed file atomically, so a running server never sends half of one. */
function writeBeside(/** @type {string} */ file, /** @type {Buffer} */ body) {
  const part = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(part, body);
  fs.renameSync(part, file);
}

function main() {
  let n = 0;
  for (const file of textFiles(WEB)) {
    const raw = fs.readFileSync(file);
    if (raw.length < MIN_BYTES) continue;
    writeBeside(
      `${file}.br`,
      zlib.brotliCompressSync(raw, {
        params: {
          [zlib.constants.BROTLI_PARAM_QUALITY]: zlib.constants.BROTLI_MAX_QUALITY,
          [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
        },
      }),
    );
    writeBeside(`${file}.gz`, zlib.gzipSync(raw, { level: zlib.constants.Z_BEST_COMPRESSION }));
    n++;
  }
  console.log(`[precompress] ${n} files → .br and .gz`);
}

if (require.main === module) main();
module.exports = { main };
