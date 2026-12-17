import { html, safeUrl } from './escaping.js';

// The address starts the attribute, quoted or not: reported. A fixed prefix and safeUrl() pass.
export const links = (/** @type {string} */ to, /** @type {string} */ version) => [
  html`<a href="${to}">x</a>`,
  html`<form action=${to}></form>`,
  html`<a href="${safeUrl(to)}"><link href="/x.css?v=${version}"></a>`,
];
