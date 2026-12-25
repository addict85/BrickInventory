# Contribution rules

The working rules of this repository, for people. The same rules, in German, steer AI agents in
[`CLAUDE.md`](../CLAUDE.md); when the two differ, CLAUDE.md wins and this page gets fixed.
How to set up and run a first test: [CONTRIBUTOR-QUICKSTART.md](CONTRIBUTOR-QUICKSTART.md).
Where things are: [CODEBASE-MAP.md](CODEBASE-MAP.md).

## Comments say why

- A comment explains **why** the code is the way it is, in two to five lines.
- The **history** (who reported what, what was there before, how it was measured, which
  counter-checks ran) belongs in the **commit message**, not in the code. `git log -p` and
  `git blame` find it there.
- A test checks code, not comment text. Where a reason has to stand in the code (a deliberate
  exception), it goes into the short comment.
- Test files may list their counter-checks in the header; that is part of the test.

## Language

- **English:** identifiers (variables, classes, functions), comments, test names, file and
  directory names, the database schema, the API contract (OpenAPI, Zod schemas, generated Kotlin
  types, `shared/app-interface.json`), environment variable names and, since 23.12.2026,
  commit messages (older commit messages are German).
- **German:** user-facing texts (`Web-App/public/locales/de.js`,
  `values-de/strings.xml`, mail texts, error messages shown in the UI), in Swiss spelling and with
  «…» quotes. Every new user-facing text also exists in English, French and Italian.
- Exceptions: stored values, wire values of older clients and foreign names
  ([ADR 0004](../Web-App/docs/adr/0004-german-names-that-stay.md),
  [ADR 0006](../Web-App/docs/adr/0006-wire-names-outside-the-rule.md)). The German color and
  category words (`shared/{color,category}-words.json`) are generated as code for both apps.
- A renamed environment variable keeps its old name as a fallback (see [SUPPORT.md](../SUPPORT.md#deprecation-policy)).
- Pull requests and issues may be written in English or German.

## Tests check behaviour

- A test **runs the code** (`buildAndRequire`, `testServer`, a browser, Robolectric) and looks at
  the result. Tests that read source text do not exist; the one exception is
  `NetworkSecurityTest` (security configuration no tool checks).
- Every new test names its **counter-check** in its header: what was broken on purpose and which
  part of the test turned red. A test that was never red is unproven.
- No test for a case a larger behavioural test already covers.
- Empty lists check nothing: create test data so that the checked fields appear in the response.
- Coverage limits: `Web-App/scripts/coverage-limits.json`, Kover in the Android build, pitest on
  the security-, network-, offline-, sync-, auth- and data-repository modules.

## Structure is checked by tools

Rules about structure go into a tool, not into a test or a review checklist:

| Area | Tool |
| --- | --- |
| Web app code patterns | Biome with `Web-App/biome/*.grit` |
| Web app layers and imports | dependency-cruiser (`npm run deps`) |
| Types | TypeScript strict (server, frontend via JSDoc, tests) |
| Android | detekt, Android Lint (warnings are errors), `moduleEdgesCheck` |
| Workflows | zizmor, `.github/scripts/release-guard.js` |

All own rules with tool and counter-check: [`Web-App/docs/checks.md`](../Web-App/docs/checks.md).

## Before you push

Web app (in `Web-App/`):

```bash
npm run lint && npm run format:check && npm run deps
npm run typecheck && npm run typecheck:frontend && npm run typecheck:tests
TEST_DATABASE_URL=postgres://tester:tester@127.0.0.1:5432/cattest REQUIRE_DB=1 npm test
# one file or area: node scripts/test-run.js test/<area>/<file>  (or test/<file>, or test/<area>)
```

Chrome for the browser tests via `CHROME_BIN`; skip them only with `SKIP_BROWSER=1`.

Android app (in `Android-App/`):

```bash
./gradlew testDebugUnitTest detekt :app:lintRelease moduleEdgesCheck koverVerifyApp
```

A red run counts as a fluke only when the test is green on its own **and** CI is green on the same
commit.

## Contract and settings

- The API contract is written in Zod (`Web-App/src/contract`). Regenerate everything derived from
  it with `npm run contract`; never edit `docs/openapi-v2.json`, `frontend-types/contract.d.ts`,
  `shared/app-interface.json` or `core-contract` by hand. CI fails on a difference.
- A new or changed setting goes through `.env` only: update `Web-App/.env.example`,
  `Web-App/scripts/ops/env-setting.sh` where scripts read it, and the docs. Operators never edit
  `compose.yaml`.

## Commits and pull requests

- Small, topical commits; the message says why (German, see above).
- Every commit is signed off (`git commit -s`, [DCO](../CONTRIBUTING.md)); the `DCO` workflow checks it.
- AI-assisted commits carry a `Co-Authored-By:` trailer and go through a reviewed pull request
  ([GOVERNANCE.md](../GOVERNANCE.md#ai-generated-code)).
- Security decisions and accepted residual risks are documented in
  [`docs/SECURITY-DESIGN.md`](SECURITY-DESIGN.md) in the same pull request.
- Merges to `main` are done by a maintainer.
