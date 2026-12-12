import { rawHtml } from './escaping.js';

// The bypass the old rule let through: the joined list sits in a variable first. A literal stays allowed.
export const options = (/** @type {string[]} */ names) => {
  const joined = names.map(n => `<option>${n}</option>`).join('');
  return [rawHtml(joined), rawHtml('<hr>')];
};
