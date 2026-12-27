'use strict';
/**
 * Shared parts of the counter-check tools: where test files and their patches live, the header of a
 * test file, and the fields of a patch. One layout for both apps, so one runner and one CI rule.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const PATCH_DIR = 'test-counterchecks';

/** A test file of either app, by its path from the repository root. */
const WEB_TEST = /^Web-App\/test\/.+\.test\.(js|ts)$/;
const ANDROID_TEST = /^Android-App\/(?:build-logic\/)?[^/]+\/src\/test\/.+Test\.kt$/;
const isTestFile = (/** @type {string} */ f) => WEB_TEST.test(f) || ANDROID_TEST.test(f);

/**
 * Tests that need their counter-check as a patch: security, money, data loss and sync. There a test that
 * proves nothing costs an account, a price or an entry; elsewhere the line in the test's header is enough,
 * and a patch per detail of the interface would only deter contributors.
 */
const PATCH_AREAS = [
  // Web: the areas around sign-in, access and rights, whatever the test looks at.
  /^Web-App\/test\/(security|session|login|devices|shares)\//,
  // Web: money, stored data and sync by subject; screens (`-ui`, `-browser`) of these subjects are exempt.
  /^Web-App\/test\/(account|db|household|vouchers)\/(?!.*-(ui|browser)\.test)/,
  /^Web-App\/test\/(?!.*-(ui|browser)\.test).*\/[^/]*(money|price|purchase|currency|exchange|valuation|curve|csv-import|delete|trash|undo|backup|restore|outbox|offline|idempotency|secret|data-key)[^/]*$/,
  // Android: the modules that hold keys, sessions, offline data and the outbox, and the money type.
  /^Android-App\/core-(security|network|auth|offline|data|data-sync|data-share|data-remote)\//,
  /^Android-App\/.*\/Money\w*Test\.kt$/,
];
const needsPatch = (/** @type {string} */ f) => isTestFile(f) && PATCH_AREAS.some(p => p.test(f));

/** @param {string[]} args */
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });

/** The directory holding the patches of one test file. @param {string} testFile */
const patchDirOf = testFile => `${PATCH_DIR}/${testFile}`;

/** Every patch below test-counterchecks/, as { test, letter, file }. */
function allPatches() {
  const out = [];
  const base = path.join(ROOT, PATCH_DIR);
  if (!fs.existsSync(base)) return out;
  for (const rel of fs.readdirSync(base, { recursive: true, encoding: 'utf8' })) {
    const f = rel.split(path.sep).join('/');
    const m = /^(.+)\/([A-Z]{1,2})\.patch$/.exec(f);
    if (m) out.push({ test: m[1], letter: m[2], file: `${PATCH_DIR}/${f}` });
  }
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

/** The comment lines before the first line of code (Kotlin: before the class), without comment marks. */
function header(/** @type {string} */ source) {
  const lines = [];
  let inside = false;
  for (const line of source.split('\n')) {
    const t = line.trim();
    if (!inside && /^\/\*/.test(t)) inside = true;
    if (inside || t.startsWith('//')) lines.push(t.replace(/^(\/\*\*?|\*\/|\*|\/\/)\s?/, '').replace(/\*\/$/, ''));
    if (inside && t.endsWith('*/')) inside = false;
    if (!inside && /^(class|object|internal class|@RunWith|@Config|const |test\(|describe\()/.test(t)) break;
  }
  return lines;
}

/**
 * The fields before the diff: `Breaks:` says what the patch breaks, each `Red:` names a test (or a part
 * of its name) that must fail. git apply ignores everything before the first `diff --git`.
 * @param {string} text
 */
function parsePatch(text) {
  const head = text.split(/^diff --git /m)[0] ?? '';
  const field = (/** @type {string} */ name) =>
    [...head.matchAll(new RegExp(`^${name}:\\s*(.+)$`, 'gm'))].map(m => (m[1] ?? '').trim());
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].map(m => m[2] ?? '');
  return { breaks: field('Breaks')[0] ?? '', red: field('Red'), touched };
}

module.exports = { ROOT, PATCH_DIR, WEB_TEST, ANDROID_TEST, isTestFile, needsPatch, git, patchDirOf, allPatches, header, parsePatch };
