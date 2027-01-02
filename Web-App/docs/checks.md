# Structure checks of the web app

*[Deutsch](checks.de.md) · English*

What a tool checks instead of a test, each with its purpose and an example that turns red.
The own rules are stored as data in `scripts/checks/rules.json`; `scripts/checks/check-rules.js`
requires that every file named there also appears here. `npm run lint` and `npm run deps` run
the scripts of their group side by side via `scripts/checks/run.js`.

The language of the code (English, `docs/CONTRIBUTING-RULES.md`) is a review rule: the former detectors for
German names, genitives and the line `z` have been dropped, as has the check of names in
comments and that of duplicate imports. Stored German values carry the comment
`German on purpose: <reason>`. Only the contract (`scripts/generate/contract-naming.js`) still checks
German enum values, because they are wire values of published clients.

| Check | Tool | Purpose | Example of a violation |
|---|---|---|---|
| **Biome plugins** (`biome.json`, `biome/*.grit`) | `npm run lint` | | |
| `biome/clock.grit` | Biome | time only via `k.clock` / `d.clock` (also in `routes/`, `startup/`, `jobs/`) | `Date.now()` in a service |
| `biome/config-at-start.grit` | Biome | read `config()` only at start | `config()` in a service |
| `biome/numeric-row-fields.grit` | Biome | money and quantities in row types are numbers | `avg_purchase_price: string \| null` |
| `biome/one-channel.grit` | Biome | one account channel, events via `src/infra/event.ts` | a second `AsyncLocalStorage` |
| `biome/one-transaction-form.grit` | Biome | one form of the unit of work: `k.transact(t => …)` | `db.transaction()` in a service |
| `biome/outbound-http.grit` | Biome | outbound HTTP only via `src/infra/fetch.ts` | global `fetch()` in `src/` |
| `biome/password-check.grit` | Biome | compare passwords in one place | `argon2.verify()` outside `passwordHash.ts` |
| `biome/relative-import-type.grit` | Biome | no relative `import('./x').T` in types | `import('./context').X` |
| `biome/server-bans.grit` | Biome | no process-wide state via `global` or `Proxy` | `globalThis.cache = …` |
| `biome/silent-catch.grit` | Biome | no silent `catch` | `catch {}` without a message |
| `biome/sql-in-repositories.grit` | Biome | SQL only in repositories and `readPort.ts` | `SELECT … FROM` in a service |
| `biome/sync-fs.grit` | Biome | no synchronous file calls (`*Sync(`) in `src/`; exempt only code that runs once per process (list in `biome.json`) | `fs.existsSync()` in the request path |
| `biome/thin-routes.grit` | Biome | routes stay thin: no `try`, no own error response | `res.status(400).json(…)` in `routes/` |
| `biome/transaction-body.grit` | Biome | in `k.transact` only queries via `t` | `k.db.get()` in the transaction body |
| `biome/ui-url-attributes.grit` | Biome | `href`, `src`, `srcset`, `action`, `formaction` in `html` templates only via `safeUrl()` | `href="${link}"` |
| `biome/ui-api-wrapper.grit` | Biome | the interface calls the API only via `api()`/`apiRaw()` | `fetch('/api/…')` in `public/js` |
| `biome/ui-inline-style.grit` | Biome | no inline styles | `el.style.display = 'none'` |
| `biome/ui-markup.grit` | Biome | markup only via `setHtml()`/`insertHtml()` | `el.innerHTML = s` |
| `biome/ui-raw-html.grit` | Biome | `rawHtml()` only with a literal | `rawHtml(text)` |
| `biome/ui-storage.grit` | Biome | browser storage only via `core/storage.js` | `localStorage.getItem()` in a view |
| `biome/view-state.grit` | Biome | module state in a `viewState()` object | a module-level `let` in a view |
| **dependency-cruiser** (`.dependency-cruiser.cjs`, ranking `scripts/checks/layers.js`) | `npm run deps` | | |
| Layers (`level:*`, `finance-layer:*`) | dependency-cruiser | an area imports only lower levels | `src/settings` imports `src/finances` |
| Area boundaries (`area-only-via-index`, `foreign-repository`, `outer-layers-not-to-repositories`, `leaves-stay-leaves`, `read-port-is-sql-only` …) | dependency-cruiser | other areas only via `index.ts`, their HTTP side only via `http/index.ts` | `routes/` imports `src/sets/repository/…` |
| Routes and edge (`route-*`, `routes-*`, `express-only-at-http-edge`, `http-side-only-from-outside`, `startup-not-to-routes`) | dependency-cruiser | Express and routes only at the HTTP edge | a service imports `express` |
| Infrastructure and jobs (`infra-knows-no-domain`, `db-is-infrastructure`, `jobs-not-to-db`, `queue-knows-no-domain`, `clients-only-via-sources` …) | dependency-cruiser | infrastructure knows no domain areas | `src/infra` imports `src/sets` |
| Hygiene (`no-circular`, `no-orphans`, `not-to-unresolvable`, `no-late-require`) | dependency-cruiser | no cycles, no dead modules | two modules import each other |
| Interface (`ui-*`) | dependency-cruiser | levels `core` → `generic` → `components` → `views` | a view imports another one |
| **Check scripts** (`scripts/checks/check-*.js`) | | | |
| `scripts/checks/check-api-contract.js` | `npm run check-contract` (by hand) | responses of a running server match the contract | a GET route delivers a field without a schema |
| `scripts/checks/check-bundle-size.js` | `npm run lint` | bundle sizes (gzip) below `scripts/checks/bundle-budget.json` | a budget below the measured size |
| `scripts/checks/check-test-strictness.js` | `npm run typecheck:tests` | tests with `strictNullChecks` and `noImplicitAny`, except the old files in `test/strictness-exceptions.json`; the list only gets shorter | a new test with an untyped parameter |
| `scripts/checks/check-compat.js` | `npm run lint` | every fallback for an earlier version is listed with `removeAfter` in `compat.json` and is not yet due | `package.json` at 3.0.0 while `compat: role-beides` is in the code |
| `scripts/checks/check-renamed-variables.js` | `npm run lint` | the old variable names in `compose.yaml` (`${NEW:-${OLD}}`) and `scripts/ops` (`setting NEU ALT`) are exactly those from `variables` of `env-renamed-variables` in `compat.json`, which the server also reads | a new `${X_DIR:-${X_ORDNER}}` in `compose.yaml` without an entry → lint red |
| `scripts/checks/check-licenses.js` | `npm run lint` | every delivered npm package (production dependencies, `license` from `node_modules`) and every file under `public/vendor` is under a licence of the allow list in `licenses.json`, compatible with AGPL-3.0-or-later; the build writes the same list for the dialog “Open-source licences” | a production package under GPL-2.0-only → lint red (`test/ops/check-licenses.test.js`) |
| `scripts/checks/check-system-frames.js` | `npm run lint` | every call of `asSystem`, `inSystemContext` and `inSystemFrame` (row security lifted) is listed with a reason in `scripts/checks/system-frames.json` | a new `asSystem(db, '…', accounts.foo)` without an entry → lint red |
| `scripts/checks/check-counter-checks.js` | `npm run lint` | every counter-check in a test header names an existing test | `→ red: “a test that does not exist”` |
| `scripts/checks/check-test-names.js` | `npm run lint` | test files are named after what they check: no name and no header names a review round, wave, block or finding number; domain words such as bcrypt "rounds" stay allowed | `test/ui/ux-wave2-browser.test.js` or "UX review 30 (N4)" in the test header |
| `scripts/checks/check-comment-history.js` | `npm run lint` | comments say why, not the history: no dates, rounds, "used to", "previously" and no measured values; a domain date stands with its reason in the exception list | `// fixed before round 30` in `src/infra/clock.ts` |
| `scripts/checks/check-names.js` | `npm run lint` | no exported name under three characters (except `t` and the language codes), no German declared name; object keys and properties do not count, they hold stored values and wire names | `export const xy` or `const anzahlTeile` in `src/infra/clock.ts` |
| `scripts/checks/check-frontend-types.js` | `npm run typecheck:frontend` | no `any` in a JSDoc type of the frontend; JSDoc casts `/** @type {X} */ (…)` only up to a ceiling that only goes down (guards such as `instanceof`, `elementById`, `queryOne` instead of a cast) | a `/** @type {any} */ (x)` in `public/js` |
| `scripts/checks/check-file-length.js` | `npm run lint` | no source file over 700 lines (up to there it is a question for the review: one topic or two?), in server, scripts and frontend; only generated and third-party code is exempt, each with the command that writes it | a 701st line in `src/infra/config.ts` |
| `../tools/counterchecks/check.js`, `run.js`, `stale-heads.js` | CI (`counterchecks.yml`) | counter-checks as patches under `test-counterchecks/`: new and changed tests name one in the header; tests about security, money, data loss and sync have it as a patch, every patch applies and turns its test red (procedure in `docs/CONTRIBUTING-RULES.md`) | a changed test under `test/security` without `test-counterchecks/<path>/A.patch` |
| `scripts/checks/check-deprecated.js` | `npm run typecheck:frontend` | the interface reads no deprecated contract field | `settings.price_cache_ttl` in `public/js` |
| `scripts/checks/check-facade-width.js` | `npm run lint` | a facade (`area.ts`) has at most 45 services, without an exception list; a wider area splits into sub-areas | `MAX_SERVICES` below the widest facade |
| `scripts/checks/check-locale-texts.js` | `npm run lint` | user-facing texts: menu paths, old names, no dead keys | a key that no code reads |
| `scripts/checks/check-contrast.js` | `npm run lint` | colour tokens of all designs, light and dark: text ≥ 4.5:1, chart lines and field borders ≥ 3:1 | `--mut` in the design «brick» back at `#52606f` (4.32:1 on the page background) |
| `scripts/checks/check-security-doc.js` | `npm run lint` | numbers in `docs/SECURITY-DESIGN.md` equal the code | a marked number changed only in the document |
| `scripts/checks/check-table-owners.js` | `npm run deps` | tables are written and read only by their owner | `INSERT` into a foreign table |
| `scripts/checks/check-unused.js` | `npm run deps` (knip) | no unused files and exports; an export only a test or a script reads carries `@internal`, and that mark is red once neither reads the name | an export that only its own file or a test uses |
| `scripts/generate/contract-naming.js` | `npm run contract` | wire names snake_case, enum values not German | a field `setNummer` |
| `scripts/generate/contract-opaque.js` | `npm run contract` | no contract field without a schema | `z.unknown()` in a response |
| `scripts/frontend-checks.js` | `npm run build` | every handler in the markup is registered | `data-action="x"` without an entry |
| `../.github/scripts/release-guard.js` | `web-ci.yml` | release properties that zizmor does not check | a release workflow without a mandatory property |
| **Performance** | | | |
| `scripts/ops/loadtest.js --latency`, `scripts/ops/latency-budget.json` | CI (`web-ci.yml`, job `perf-budget`) | p95 of gallery (also by value), profit and loss, finance overview (also with parts and figures), value curve and data export with 5000 sets and 100,000 parts | a value sort that again revalues every page |
| `scripts/ops/loadtest.js --concurrent`, `loadtest-budget.json` (`concurrent`) | CI (`web-ci.yml`, job `load-concurrent`, mandatory via `test`) | 50 concurrent users: lists p95 < 250 ms, no errors, event loop delay p99 < 50 ms, also during the catalogue import | a list that takes one connection per row under load |
| `test/db/query-budget-db.test.js` (`X-Query-Count`, `QUERY_BUDGET`) | `npm test` | statements per read endpoint do not grow with the collection, at most 40 | one query per row (N+1) |
| `test/db/explain-gate-db.test.js` | `npm test` | no seq scan on per-account tables in the plans of the main read accesses (200 accounts, after `ANALYZE`) | a missing index on `user_id` |
| `test/collection/csv-import-budget-db.test.js` | `npm test` | catalogue import: duration proportionally under 60 s, peak RSS under 300 MB | `INSERT` of 50 rows instead of blocks |
| `lighthouserc.json`, `lighthouserc.mobile.json`, `../.github/scripts/lighthouse.sh`, `lighthouse-collect.js` | CI (`web-ci.yml`, job `lighthouse`, mandatory via `test`) | signed in against the demo (21,000 parts), all main views: five runs per page, fifteen where the blocking time lies within 30 % of its budget, above or below, each metric judged by its own median over all of them: desktop LCP < 1.2 s, CLS < 0.02, TBT < 100 ms; phone with throttling LCP < 2.5 s, CLS < 0.1, TBT < 200 ms; accessibility 100. The phone has a constant speed (`benchmarkIndex` 650, i.e. multiplier 4 on a runner of index 2600): `lighthouse-collect.js` records each run, measures the runner before, at and after its start, judges the recording with the multiplier of the mean, repeats a run during which the speed more than doubled or halved, and ends red outside index 1040 to 5200; speed and multiplier stand beside the medians | a gallery image without a fixed size (CLS) |
| `stryker.config.json` (`npm run mutation`) | CI (`web-mutation.yml`, nightly) | mutation score ≥ 80 % in `src/finances`, `src/parts`, `src/sets` | a comparison `<` whose `<=` no test notices |
| `web-ci.yml`, step “Duration of the suite” | CI (job `test`) | the full suite (slowest part) under 15 minutes | a test file that pushes a part over the limit |
| **Types** | | | |
| `tsconfig.json` | `npm run typecheck` | server strict | an unused parameter |
| `tsconfig.frontend.json`, `tsconfig.frontend-scripts.json` | `npm run typecheck:frontend` | interface via JSDoc (`checkJs`), strict | a wrong field name from `contract.d.ts` |
| `tsconfig.test.json` | `npm run typecheck:tests` | tests via JSDoc, without `noImplicitAny`/`strictNullChecks` | a call with the wrong arity |
| **Coverage** | | | |
| `scripts/coverage-limits.json` | `npm run coverage`, CI (`scripts/coverage.js`) | minimum coverage per part (overall, server, clients, jobs, interface) | a part falls below its limit |
| **Contract** | | | |
| `npm run contract` + `git diff --exit-code` | CI (`web-ci.yml`) | generated files (OpenAPI, `contract.d.ts`, Kotlin, `shared/api-usage.json`) are up to date | a contract change without regenerated files |

`scripts/ops/check-archive.sh` and `scripts/ops/check-image.sh` check during operation (backup archive,
image signatures), not the structure of the code.

## Why the check scripts stay own code

On 17 Dec 2026 every script under `scripts/checks/` was compared against Biome (rules and Grit) and
dependency-cruiser. None could be replaced without loss:

| Script | What a tool cannot do |
|---|---|
| `check-api-contract.js` | queries a running server; static tools see no responses |
| `check-bundle-size.js` | measures gzip sizes of the built bundles |
| `check-compat.js` | compares `compat.json` with the version in `package.json` and the markers in the whole tree |
| `check-contrast.js` | computes contrast ratios from the colour tokens |
| `check-counter-checks.js` | checks that test names in the test header exist as tests (across files) |
| `check-test-names.js` | reads file names and test headers; Biome sees neither file names nor the text of comments |
| `check-comment-history.js` | Biome Grit does not see comments (they are trivia, not a node); the script reads them with a small lexer |
| `check-names.js` | Biome's `useNamingConvention` checks the casing, not length and language; the script reads the declarations with swc |
| `check-frontend-types.js` | tsc has no ban on `any` in JSDoc and does not count casts; the script counts both |
| `check-file-length.js` | one limit for all directories including `scripts/`, with an exception list that names the generating command for each entry |
| `check-deprecated.js` | knows the contract fields marked as deprecated; tsc does not report `@deprecated` as an error |
| `check-facade-width.js` | counts services per `area.ts` (also in sub-areas) against the fixed limit; Grit does not count |
| `check-licenses.js` | reads the licence fields of all delivered packages; Biome and knip know no licences |
| `check-locale-texts.js` | checks user-facing texts and dead keys against the code |
| `check-rules.js` | keeps `rules.json`, this page and the files in step |
| `check-security-doc.js` | compares numbers in `docs/SECURITY-DESIGN.md` with the code |
| `check-renamed-variables.js` | Grit sees neither YAML nor shell, and the list must match `compat.json` |
| `check-system-frames.js` | Grit would find `asSystem(…)`, but not the list with a reason per call |
| `check-table-owners.js` | reads table names from SQL texts; dependency-cruiser only sees imports |
| `check-test-strictness.js` | runs tsc strictly per file, except a list that only shrinks |
| `check-unused.js` | calls knip; it already is the tool |

`layers.js` and `table-owners.js` are data for dependency-cruiser and `check-table-owners.js`,
not checks of their own.
