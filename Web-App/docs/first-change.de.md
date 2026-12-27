# Erste Änderung

*Deutsch · [English](first-change.md)*

Der Weg einer typischen Änderung durch den Server, am Beispiel „eine neue Route im Bereich
`wanted`“. Wo was hingehört, steht in [architecture.md](architecture.de.md); diese Seite sagt, in
welcher Reihenfolge man es anfasst und womit man prüft. Arbeitsregeln (Sprache, Kommentare,
Tests): [`docs/CONTRIBUTING-RULES.md`](../../docs/CONTRIBUTING-RULES.md) (englisch).

## Vorbereiten

```bash
npm ci --ignore-scripts && npm rebuild esbuild
npm run build                      # dist/ (Server) und dist/public/ (Oberfläche)
export TEST_DATABASE_URL=postgres://tester:test@localhost/cattest REQUIRE_DB=1
node scripts/test-run.js test/wanted   # ein Ordner oder eine Datei
```

| Teil | Sprache | Geprüft durch |
|---|---|---|
| Server (`server.ts`, `src/`, `routes/`, `jobs/`, `db/`, `clients/`, `startup/`) | TypeScript | `npm run typecheck` |
| Oberfläche (`public/js/`, `views/`) | JavaScript mit JSDoc, ES-Module | `npm run typecheck:frontend` |
| Tests (`test/`) | JavaScript, CommonJS, laufen gegen `dist/` | `npm run typecheck:tests` |
| Werkzeuge (`scripts/`: `checks/`, `generate/`, `ops/`) | JavaScript, CommonJS | Biome |

## Schritte

1. **Vertrag** (`src/contract/wanted.ts`): die Route als Schlüssel mit `access`, `query`/`input`
   und `response` in zod. Felder `snake_case`, Pfade englisch im Plural. Dann `npm run contract`:
   Es schreibt OpenAPI, `frontend-types/contract.d.ts`, die Kotlin-Typen der App und
   `shared/app-interface.json`. Diese Dateien gehören in denselben Commit.
2. **Datenbank**, falls nötig: eine neue Datei in `db/migrations/` mit der nächsten freien Nummer
   ([Nummern](ops/MIGRATIONS.de.md#nummern); ein Index auf eine grosse Tabelle:
   [ohne Sperre](ops/MIGRATIONS.de.md#indizes-ohne-sperre)). Eine neue Tabelle bekommt einen Besitzer in
   `scripts/checks/table-owners.js`; neue Rechte stehen in `postgres/app-role.sh`, nicht in der
   Migration. Danach `npm run build && npm run schema:snapshot`.
3. **Repository** (`src/wanted/repository/…`): das SQL, parametrisiert, nur über eigene Tabellen.
   Fremde Tabellen über Lese-Port oder Lesemodell (Tabelle in architecture.md, „Datenzugriff“).
4. **Dienst** (`src/wanted/<name>.ts`): `export async function x(k: WantedContext, …)`. Schreibt er
   mehr als eine Zeile, dann in `k.transact(async t => …)` und nur über `t`. Eine Absage ist
   `failDomain(...)`, kein Rückgabewert.
5. **Fassade** (`src/wanted/area.ts`): den Dienst mit `bound(k)(…)` eintragen. Wird die Fassade zu
   breit, meldet `check-facade-width.js` das; dann gehört der Dienst in einen Teilbereich.
6. **Route** (`routes/api/wanted.ts`): `router.endpoint('GET /api/v2/…', async req => …)` ruft nur
   den Dienst über `d`. Kein `try`, kein SQL, keine Datei.
7. **Oberfläche**, falls nötig: Aufruf über `public/js/generic/api.js`, Texte in allen Sprachen
   (`public/locales/{de,en,fr,it}.js` bzw. `public/locales/<bereich>/…`), Aufbau in
   [frontend.md](frontend.de.md). Danach `npm run build:frontend`.
8. **Test** (`test/wanted/<name>-db.test.js`): ein Verhaltenstest über die echte Route
   (`testServer`) oder den Dienst (`buildAndRequire`), mit Daten, in denen die geprüften Felder
   vorkommen. Der Kopf nennt die **Gegenprobe**: was man kaputt macht und welcher Teil dann rot
   wird. Einmal wirklich rot sehen, dann zurücksetzen.

## Vor dem Push

```bash
npm run lint && npm run format:check && npm run deps
npm run typecheck && npm run typecheck:frontend && npm run typecheck:tests
npm test
```

Rot in `lint` oder `deps` ist eine Regel aus [checks.md](checks.de.md); die Meldung nennt die Datei.
Ein roter Test ist erst dann ein Ausrutscher, wenn er einzeln grün läuft und die CI auf demselben
Stand grün ist.

## Häufige Stolpersteine

- `Date.now()` im Server: verboten, die Zeit kommt über `k.clock` (Tests stellen sie vor).
- Ein Import aus einem fremden Bereich an seiner `index.ts` vorbei: `npm run deps` lehnt ihn ab.
- Ein deutscher Bezeichner: Biome meldet ihn; erlaubt nur für gespeicherte Werte
  ([ADR 0004](adr/0004-german-names-that-stay.de.md)).
- Ein Ausweichweg für alte Daten oder Clients braucht einen Eintrag in `compat.json` mit
  `removeAfter` und eine Markierung `compat: <id>` im Code.
