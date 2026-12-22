# ADR 0001: The interface stays JavaScript with JSDoc types

*[Deutsch](0001-frontend-stays-javascript.de.md) · English*

**Status:** accepted. **Scope:** `public/js/`, `public/i18n.js`, `test/`.

## Decision

The interface and the tests are JavaScript (ES modules or CommonJS), checked with `checkJs`
and the same strict settings as the server (`tsconfig.frontend.json`,
`tsconfig.test.json`). The server is TypeScript.

## Reasons

- The browser loads exactly the code that jsdom and Chrome execute in the tests; esbuild only
  bundles. There is no second translation step between the source and what is checked.
- JSDoc with `checkJs` gives the same strictness as TypeScript (unused parameters, missing
  returns are errors).
- The tests load the built modules like production does (`buildAndRequire`).

## When to decide again

When types become necessary that JSDoc cannot express. So far that is not the case.
