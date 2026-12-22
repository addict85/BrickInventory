# First change

*[Deutsch](first-change.de.md) · English*

The path of a typical change through the server, using the example “a new route in the area
`wanted`”. Where things belong is in [architecture.md](architecture.md); this page says in
which order to touch them and what to check with. Working rules (language, comments,
tests): [`CLAUDE.md`](../../CLAUDE.md) (in German; summarised in [`CONTRIBUTING.md`](../../CONTRIBUTING.md)).

## Preparing

```bash
npm ci --ignore-scripts && npm rebuild esbuild
npm run build                      # dist/ (server) and dist/public/ (interface)
export TEST_DATABASE_URL=postgres://tester:test@localhost/cattest REQUIRE_DB=1
node scripts/test-run.js test/wanted   # a folder or a file
```

| Part | Language | Checked by |
|---|---|---|
| Server (`server.ts`, `src/`, `routes/`, `jobs/`, `db/`, `clients/`, `startup/`) | TypeScript | `npm run typecheck` |
| Interface (`public/js/`, `views/`) | JavaScript with JSDoc, ES modules | `npm run typecheck:frontend` |
| Tests (`test/`) | JavaScript, CommonJS, run against `dist/` | `npm run typecheck:tests` |
| Tools (`scripts/`: `checks/`, `generate/`, `ops/`) | JavaScript, CommonJS | Biome |

## Steps

1. **Contract** (`src/contract/wanted.ts`): the route as a key with `access`, `query`/`input`
   and `response` in zod. Fields `snake_case`, paths in English and plural. Then `npm run contract`:
   it writes OpenAPI, `frontend-types/contract.d.ts`, the Kotlin types of the app and
   `shared/app-interface.json`. These files belong in the same commit.
2. **Database**, if needed: a new file in `db/migrations/` with the next free number
   ([numbers](ops/MIGRATIONS.md#nummern); an index on a large table:
   [without locking](ops/MIGRATIONS.md#indizes-ohne-sperre)). A new table gets an owner in
   `scripts/checks/table-owners.js`; new privileges go into `postgres/app-role.sh`, not into the
   migration. Then `npm run build && npm run schema:snapshot`.
3. **Repository** (`src/wanted/repository/…`): the SQL, parameterised, only over own tables.
   Foreign tables via a read port or read model (table in architecture.md, “Data access”).
4. **Service** (`src/wanted/<name>.ts`): `export async function x(k: WantedContext, …)`. If it writes
   more than one row, then in `k.transact(async t => …)` and only via `t`. A refusal is
   `failDomain(...)`, not a return value.
5. **Facade** (`src/wanted/area.ts`): enter the service with `bound(k)(…)`. If the facade becomes too
   wide, `check-facade-width.js` reports it; then the service belongs in a sub-area.
6. **Route** (`routes/api/wanted.ts`): `router.endpoint('GET /api/v2/…', async req => …)` only calls
   the service via `d`. No `try`, no SQL, no file.
7. **Interface**, if needed: call via `public/js/generic/api.js`, texts in all languages
   (`public/locales/{de,en,fr,it}.js` or `public/locales/<area>/…`), structure in
   [frontend.md](frontend.md). Then `npm run build:frontend`.
8. **Test** (`test/wanted/<name>-db.test.js`): a behaviour test via the real route
   (`testServer`) or the service (`buildAndRequire`), with data in which the checked fields
   occur. The header names the **counter-check**: what you break and which part then turns
   red. See it really red once, then revert.

## Before pushing

```bash
npm run lint && npm run format:check && npm run deps
npm run typecheck && npm run typecheck:frontend && npm run typecheck:tests
npm test
```

Red in `lint` or `deps` is a rule from [checks.md](checks.md); the message names the file.
A red test is only a fluke if it runs green on its own and the CI is green on the same
state.

## Common pitfalls

- `Date.now()` in the server: forbidden, time comes via `k.clock` (tests set it forward).
- An import from a foreign area bypassing its `index.ts`: `npm run deps` rejects it.
- A German identifier: Biome reports it; allowed only for stored values
  ([ADR 0004](adr/0004-german-names-that-stay.md)).
- A fallback for old data or clients needs an entry in `compat.json` with
  `removeAfter` and a mark `compat: <id>` in the code.
