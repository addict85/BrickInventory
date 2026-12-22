# ADR 0009: Interface without a framework

*[Deutsch](0009-frontend-without-framework.de.md) · English*

**Status:** accepted. **Scope:** `public/js`, `scripts/build-frontend.js`. Complements
[ADR 0001](0001-frontend-stays-javascript.md) (JavaScript with JSDoc types).

## Decision

The web interface is JavaScript without a framework (no React, Vue, Svelte): views are modules with
a state object (`viewState()`), markup is created via the tagged template `html` and
`setHtml()`, data via `api()`. esbuild bundles, `check-bundle-size.js` keeps budgets.

## Reasons

- The pages are lists, forms and charts; a virtual DOM brings no advantage for this, but costs
  run time and bundle size (start budget below 112 KB gzip).
- Fewer dependencies mean less supply chain and fewer forced rewrites with major versions.
- Escaping and safe addresses are enforced in one place (`biome/ui-markup.grit`,
  `ui-raw-html.grit`, `ui-url-attributes.grit`); a framework would have its own exceptions.

## Consequences

Patterns a framework would bring (state, routes, events) are own small modules under
`public/js/core`; the Grit rules and dependency-cruiser keep their boundaries.
