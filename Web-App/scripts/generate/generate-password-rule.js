#!/usr/bin/env node
'use strict';
/**
 * Generates the password minimum length of the server, the browser and the app from
 * shared/password-rule.json, like the word lists: the server enforces it and both UIs announce it,
 * so a hand copy that drifts would promise a length the server refuses. `--check` only compares (CI).
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..');
const SOURCE = path.join(ROOT, 'shared', 'password-rule.json');
const HINT =
  'GENERATED from shared/password-rule.json by Web-App/scripts/generate/generate-password-rule.js — do NOT edit by hand.';

/** @param {number} n */
function outputs(n) {
  return [
    {
      file: path.join(ROOT, 'Web-App', 'src', 'account', 'credentials', 'passwordLength.ts'),
      content: `// ${HINT}\n\n/** Minimum length of a new password; shorter ones get password_too_short. */\nexport const PASSWORD_MIN_CHARS = ${n};\n`,
    },
    {
      file: path.join(ROOT, 'Web-App', 'public', 'password-rule.js'),
      content: `// ${HINT}\n\n/** Minimum length of a new password; the server rejects shorter ones. */\nexport const PASSWORD_MIN_CHARS = ${n};\n`,
    },
    {
      file: path.join(
        ROOT,
        'Android-App',
        'core-model',
        'src',
        'main',
        'java',
        'ch',
        'brickinventoryapp',
        'model',
        'util',
        'PasswordRule.kt',
      ),
      content: `package ch.brickinventoryapp.model.util\n\n// ${HINT}\n\n/** Minimum length of a new password; the server rejects shorter ones (password_too_short). */\npublic const val PASSWORD_MIN_CHARS: Int = ${n}\n`,
    },
  ];
}

if (require.main === module) {
  const check = process.argv.includes('--check');
  const n = JSON.parse(fs.readFileSync(SOURCE, 'utf8')).minChars;
  if (!Number.isInteger(n) || n < 1)
    throw new Error(`shared/password-rule.json: minChars must be a positive integer, is ${n}`);
  for (const { file, content } of outputs(n)) {
    // A checkout of only the web app (Docker build) has no Android app and no shared/.
    if (!fs.existsSync(path.dirname(file))) {
      console.log(`[password-rule] skipped, folder missing: ${path.relative(ROOT, path.dirname(file))}`);
      continue;
    }
    let current = null;
    try {
      current = fs.readFileSync(file, 'utf8');
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'ENOENT') throw e;
    }
    if (current === content) continue;
    if (check) {
      console.error(
        `[password-rule] outdated: ${path.relative(ROOT, file)} (node scripts/generate/generate-password-rule.js)`,
      );
      process.exitCode = 1;
      continue;
    }
    fs.writeFileSync(file, content);
    console.log(`[password-rule] ${path.relative(ROOT, file)}`);
  }
}

module.exports = { outputs };
