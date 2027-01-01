'use strict';

// What a run reports besides the results: files no tool could check, and the files a deadline cut off.
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

/** Red files at the top level: which ones only failed on the deadline, how many for other reasons.
 * @param {string} tap @param {string[]} files */
function deadlineError(tap, files) {
  /** @type {string[]} */
  const deadline = [];
  let other = 0;
  for (const block of tap.split(/\n(?=(?:not )?ok \d+ - )/).filter(b => b.startsWith('not ok'))) {
    // The name is the file (it itself ran too long) or a test in it (location).
    const name = /^not ok \d+ - (.*)/.exec(block)?.[1]?.trim() ?? '';
    const place = /location: '(.+?):\d+:\d+'/.exec(block)?.[1] ?? name;
    const file = files.find(d => [name, place].some(x => path.resolve(ROOT, d) === path.resolve(ROOT, x)));
    if (file && /testTimeoutFailure|timed out after/.test(block)) {
      if (!deadline.includes(file)) deadline.push(file);
    } else other++;
  }
  return { deadline, other };
}

/**
 * How many files only skip for lack of a tool: without Chrome the browser files are green without
 * having checked. They only skip with SKIP_BROWSER=1 (otherwise REQUIRE_BROWSER=1 is forced).
 * @param {string[]} browser
 */
function withoutTool(browser) {
  return `skipped: ${skipped(browser).skippedBrowser} browser files without Chrome (CHROME_BIN, SKIP_BROWSER=1)`;
}

/** @param {string[]} browser */
function skipped(browser) {
  let chromeFound = true;
  // The same search as the browser tests; the path as an expression, so that tsc does not check the test helper too.
  try {
    chromeFound = !!require(path.join(ROOT, 'test', 'helpers', 'app-browser.js')).chrome();
  } catch {
    /* REQUIRE_BROWSER=1: red instead of silent */
  }
  return { skippedBrowser: chromeFound ? 0 : browser.length };
}

module.exports = { withoutTool, skipped, deadlineError };
