# Contribution rules

The one rule file of this repository, for people and for AI agents ([`CLAUDE.md`](../CLAUDE.md) only
adds what concerns agents). Set-up and first test: [CONTRIBUTOR-QUICKSTART.md](CONTRIBUTOR-QUICKSTART.md).
Where things are: [CODEBASE-MAP.md](CODEBASE-MAP.md).

**New here?** You need four things: the change, a test that runs it, the checks for the app you
touched, and `git commit -s`. If something else on this page is missing, a maintainer adds it or
tells you how; nobody turns a first pull request down for it.

## Comments say why

- A comment explains **why** the code is the way it is, in two to five lines.
- The **history** (who reported what, what was there before, how it was measured) belongs in the
  **commit message**. `git log -p` and `git blame` find it there.
- A deliberate exception states its reason in the comment.
- Test files may list their counter-checks in the header; that is part of the test.

## Language

- **English:** identifiers, comments, test names, file and directory names, the database schema, the
  API contract, environment variable names and commit messages. (Commit messages before 23.12.2026 are
  German.)
- **User-facing texts** exist in German, English, French and Italian: `Web-App/public/locales/*.js`,
  `values*/strings.xml`, mails, error messages shown in the UI. German uses Swiss spelling, «…» quotes
  and "du". If you do not speak one of the languages, say so in the pull request; a maintainer
  completes it.
- Exceptions: stored values, wire values of older clients and foreign names
  ([ADR 0004](../Web-App/docs/adr/0004-german-names-that-stay.md),
  [ADR 0006](../Web-App/docs/adr/0006-wire-names-outside-the-rule.md)). The German colour and
  category words (`shared/{color,category}-words.json`) are generated as code for both apps.
- **Docs:** the English file is the original. A `.de.md` beside it is updated in the same commit, or by
  a maintainer.
- Issues and pull requests may be written in English or German.

## Tests check behaviour

- A test **runs the code** (`buildAndRequire`, `testServer`, a browser, Robolectric) and looks at the
  result. No test reads source text; the one exception is `NetworkSecurityTest` (security
  configuration no tool checks).
- Every new test names its **counter-check** in its header: what was broken on purpose and which part
  turned red. A test that was never red is unproven.
- No test for a case a larger behaviour test already covers.
- Empty lists check nothing: create data so that the checked fields occur in the response.
- Coverage limits: `Web-App/scripts/coverage-limits.json`, Kover in the Android build. Mutation tests:
  Stryker for the web app; pitest on Android, at least 80 % per module (the `mutation` block of the
  module's build file).

### Counter-checks as patches

Tests about **security, money, data loss and sync** also carry their counter-check as a patch, which a
machine replays. A test there that proves nothing costs an account, a price or an entry. The exact
list of paths is `PATCH_AREAS` in [`tools/counterchecks/lib.js`](../tools/counterchecks/lib.js). For
all other tests the line in the header is enough.

**Not a maintainer? You can leave the patch out.** Name the counter-check in the header; the check
"Counter-checks" may stay red, and the maintainer adds the patch before merging.

```
test-counterchecks/<path of the test file from the repo root>/<letter>.patch
```

The letter is that of the counter-check in the test header. Two fields precede the diff:

```
Breaks: what the patch breaks (one line)
Red: name of the test that must turn red (or a part of it, or the text of its message)
```

`Red:` may appear several times. The patch changes only code, never the test. To create one: break the
code, write `git diff -- <code files>` below the two fields, revert the code.

| Command | What it does |
| --- | --- |
| `node tools/counterchecks/run.js [path …]` | runs the test once without the patch (must be green) and once with it (the tests under `Red:` must be red). `--app web\|android` and `--changed <ref>` narrow the selection |
| `node tools/counterchecks/check.js --base <ref>` | the rule for pull requests: headers and patches of tests changed since `<ref>`; every patch still applies |
| `node tools/counterchecks/stale-heads.js` | finds test headers that name code that no longer exists |

CI checks the rule on every pull request and runs the patches of the touched tests; all patches run at
night.

## Structure is checked by tools

A rule about structure goes into a tool, not into a test or a review checklist:

| Area | Tool |
| --- | --- |
| Web app code patterns | Biome with `Web-App/biome/*.grit` |
| Web app layers and imports | dependency-cruiser (`npm run deps`) |
| Types | TypeScript strict (server, frontend via JSDoc, tests) |
| Android | detekt, Android Lint (warnings are errors), `moduleEdgesCheck` |
| Workflows | zizmor, `.github/scripts/release-guard.js` |

All own rules: [`Web-App/docs/checks.md`](../Web-App/docs/checks.md).

## Before you push

Run what belongs to the app you touched. CI runs everything, so you need not wait for the full suites.

Web app (in `Web-App/`):

```bash
npm run lint && npm run format:check && npm run deps
npm run typecheck && npm run typecheck:frontend && npm run typecheck:tests
export TEST_DATABASE_URL=postgres://tester:tester@127.0.0.1:5432/cattest REQUIRE_DB=1
node scripts/test-run.js test/<area>    # an area, or test/<file> for one file
npm test                                # everything
```

Chrome for the browser tests via `CHROME_BIN`; skip them only with `SKIP_BROWSER=1`.

Android app (in `Android-App/`):

```bash
./gradlew :<module>:testDebugUnitTest detekt     # the module you touched
./gradlew testDebugUnitTest detekt :app:lintRelease moduleEdgesCheck koverVerifyApp   # everything
```

A red run counts as a fluke only when the test is green on its own **and** CI is green on the same
commit.

## Contract and settings

- The API contract is written in Zod (`Web-App/src/contract`). Regenerate what is derived from it with
  `npm run contract`; never edit `docs/openapi-v2.json`, `frontend-types/contract.d.ts`,
  `shared/app-interface.json` or `core-contract` by hand. CI fails on a difference.
- A new or changed setting goes through `.env` only: update `Web-App/.env.example`, the defaults in
  `compose.yaml`, `Web-App/scripts/ops/env-setting.sh` where scripts read it, and the docs. Operators
  never edit `compose.yaml`. A renamed variable keeps its old name as a fallback
  ([SUPPORT.md](../SUPPORT.md#deprecation-policy)).

## Commits and pull requests

- Small commits by topic; the message says why, in English.
- Pull requests from a fork: every commit is signed off (`git commit -s`,
  [DCO](../CONTRIBUTING.md#license-and-origin-of-contributions-dco)).
- AI-assisted commits carry a `Co-Authored-By:` trailer
  ([GOVERNANCE.md](../GOVERNANCE.md#ai-generated-code)).
- Security decisions and accepted residual risks are documented in
  [`docs/SECURITY-DESIGN.md`](SECURITY-DESIGN.md) in the same pull request.
- A maintainer merges.
