#!/usr/bin/env node
'use strict';

/**
 * `npm run icons`: the PNG icons of the web manifest and the iOS home screen from public/assets/logo.svg.
 * The PNGs are checked in, because the logo's text depends on the fonts of the machine that renders
 * it; run this after changing the logo and commit the result.
 */
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const LOGO = fs.readFileSync(path.join(PUBLIC, 'assets', 'logo.svg'));
/** The light page background (theme-color in index.html): what iOS and a maskable icon put behind the logo. */
const BACKGROUND = '#f8fafc';

/**
 * @param {string} file below public/icons
 * @param {number} size edge in px
 * @param {number} share part of the edge the logo takes
 * @param {boolean} opaque background instead of transparency
 */
async function icon(file, size, share, opaque) {
  const inner = Math.round(size * share);
  const logo = await sharp(LOGO, { density: 72 * (inner / 256) * 4 })
    .resize(inner, inner)
    .png()
    .toBuffer();
  const base = sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: opaque ? BACKGROUND : { r: 0, g: 0, b: 0, alpha: 0 },
    },
  });
  const target = path.join(PUBLIC, 'icons', file);
  await base
    .composite([{ input: logo, gravity: 'centre' }])
    .png({ compressionLevel: 9 })
    .toFile(target);
  console.log(`written: ${path.relative(path.join(__dirname, '..', '..'), target)}`);
}

async function main() {
  fs.mkdirSync(path.join(PUBLIC, 'icons'), { recursive: true });
  await icon('icon-192.png', 192, 1, false);
  await icon('icon-512.png', 512, 1, false);
  // Maskable: launchers cut up to a circle of 80 % of the edge; the logo stays inside it.
  await icon('icon-maskable-512.png', 512, 0.62, true);
  // iOS fills transparency black and rounds the corners itself.
  await icon('apple-touch-icon.png', 180, 0.8, true);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
