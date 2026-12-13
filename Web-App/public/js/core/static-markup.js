// Elements whose markup we wrote ourselves: the page as delivered and templates from views/ that a
// part mounts later. Dangerous actions run only from these or from rendered markup with genuine()
// (registry.js); injected HTML is in neither. Only registry.js and generic/templates.js import this
// module (dependency-cruiser `ui-static-markup-importers`).

const ACTION_ELEMENTS = '[data-click],[data-change],[data-input],[data-blur],[data-keydown]';
const _static = new WeakSet();

/** Marks every action element under root as written by us. @param {ParentNode} root */
export function adoptStaticMarkup(root) {
  for (const el of root.querySelectorAll(ACTION_ELEMENTS)) _static.add(el);
}

/** @param {Element} el */
export function isStaticMarkup(el) {
  return _static.has(el);
}
