'use strict';

/**
 * Node test reporter for scripts/test-run.js: seconds per test file, as one JSON object at the end. It reads
 * the per-file summary, not the tests: a test declared through a wrapper (helpers/system-frame.js) names
 * the wrapper as its file. The CI shards deal files out by these numbers (scripts/test-durations.json).
 * @param {AsyncIterable<{ type: string, data: any }>} source
 */
module.exports = async function* durations(source) {
  /** @type {Record<string, number>} */
  const seconds = {};
  for await (const { type, data } of source)
    if (type === 'test:summary' && data?.file) seconds[data.file] = (data.duration_ms ?? 0) / 1000;
  yield `${JSON.stringify(seconds)}\n`;
};
