# shared/ — was BEIDE Apps gleich beantworten müssen

*Deutsch · [English](README.md)*

Hier liegen keine Programme, sondern **gemeinsame Wahrheiten** in zwei Formen:

* **Prüfkorpora** — Eingaben mit dem Ergebnis, das die Web-App *und* die
  Android-App liefern müssen (`set-number-corpus.json`).
* **Quellen, aus denen beide Seiten ERZEUGT werden** — Werte, die beide führen
  müssen, aber in verschiedenen Sprachen brauchen (`design-tokens.json`).

Beide Formen lösen dasselbe Problem von zwei Seiten: Ein Korpus *meldet*, wenn
die Fassungen auseinanderlaufen; eine Erzeugungsquelle *verhindert* es. Wo eine
Erzeugung möglich ist, ist sie die bessere Antwort — ein gemeldetes
Auseinanderlaufen ist immer schon eines.

## Warum es dieses Verzeichnis gibt

Manche Regeln lassen sich nicht teilen. `setNumberCandidates()` läuft in Kotlin
in der Kameraschleife, ohne Netz; dieselbe Funktion `setNumberCandidates()` läuft
in TypeScript auf dem Server (`Web-App/src/catalog/productTitle.ts`). Derselbe Gedanke, zwei Sprachen — und genau dort ist in diesem
Projekt schon mehrfach etwas auseinandergelaufen, ohne dass ein Test rot wurde.

Gemessen an der Setnummer-Erkennung, bevor es den Korpus gab:

| Regel | Server (damals `utils/produkttitel.ts`) | App |
|---|---|---|
| Mengenangabe („3696 Pcs") aussortieren | ja | **nein** |
| Jahreszahl zurückstufen | ja | **nein** |
| nach Stellenzahl ordnen (5, 4, 6, 7) | **nein** | ja |
| dreistellige Setnummern (375, 928) | **nein** | **nein** |

Beide Fassungen beantworteten dieselbe Frage unterschiedlich, und beide
verfehlten alte dreistellige Sets vollständig.

## Wie ein Korpus benutzt wird

`set-number-corpus.json` enthält unter `cases` eine Liste aus `text`, `expected`
(der ERSTE Kandidat, oder `null` für „gar keiner") und `why`. Zwei Prüfungen lesen
dieselbe Datei:

* `Web-App/test/catalog/set-number-corpus.test.js`
* `Android-App/feature-collection/src/test/java/ch/brickinventoryapp/collection/SetNumberCorpusTest.kt`

Ein neuer Fall wird **einmal** eingetragen und prüft ab sofort beide Apps. Läuft
eine Fassung weg, wird genau eine Seite rot — und man sieht am `why`, worum es
ging. Ein Fall, der nur auf einer Seite gelten kann, gehört nicht hierher: Er
wäre der Beweis, dass die Apps unterschiedlich antworten.


## `design-tokens.json` — die Farben, die beide gleich führen müssen

Beide Oberflächen sollen gleich aussehen. Über eine gemeinsame *Datei* geht das
nicht: Das Web liest CSS-Custom-Properties, die App braucht Compose-Farben.
Derselbe Wert, zwei Sprachen — und er stand entsprechend zweimal da. Von 46
Farben in `Theme.kt` nannten genau vier Zeilen, woher ihr Wert stammt; der Rest
war eine stille Abschrift.

Jetzt steht er einmal hier, und beide Seiten werden erzeugt:

```
shared/design-tokens.json
   ├─→ Web-App/public/tokens.css
   └─→ Android-App/.../ui/theme/DesignTokens.kt
```

Erzeugt von `Web-App/scripts/generate/generate-design-tokens.js` (läuft bei
`npm run build`, einzeln `npm run design:tokens`). **Die beiden Erzeugnisse
nicht von Hand ändern** — `node scripts/generate/generate-design-tokens.js --check` rechnet
im Android-Lauf nach und wird sonst rot. Sie liegen trotzdem mit im Baum, weil der Android-Build kein
Node kennt.

Die Begründungen reisen MIT: Warum die Gebraucht-Linie im Stein-Design Sand ist
und nicht blau, steht unter `_notizen` und landet als Kommentar in beiden
Erzeugnissen.

**Was NICHT hierher gehört**: Werte, die nur eine Seite kennt. Compose führt mit
`background`/`surface`/`surfaceVariant` drei Ebenen, wo das Web mit `--bg`/`--sur`
zwei führt; das Stein-Design hat im Web eine Grundplatte, die die App nicht hat.
Dieselbe Regel wie beim Korpus: Ein Fall, der nur auf einer Seite gelten kann,
wäre der Beweis, dass die Apps unterschiedlich antworten.

## `color-words.json`, `category-words.json` und `part-words.json` — die deutschen Farb-, Kategorie- und Teilewörter

Rebrickable-Farb-, Teilekategorie- und Teilenamen bleiben in den Daten englisch (BrickLink, Suche und
Filter brauchen sie); nur die Anzeige übersetzt Wort für Wort. `Web-App/scripts/generate/generate-word-lists.js`
erzeugt daraus `Web-App/public/{color,category,part}-words.js` und
`Android-App/core-ui-state/.../uistate/{ColorWords,CategoryWords}.kt` und `Android-App/core-model/.../model/words/PartWords.kt`; beide CI-Läufe prüfen mit `--check`.
Teilenamen kennen keine zusammengeschriebenen Wörter (keine `prefixes`); Masse wie „2 x 4“ bleiben stehen.

## `pairing-compare-code.json` — der Kurzvergleich beim Koppeln

Fälle aus `fp`, der sechsstelligen Zahl der App und dem Vergleichscode, den Web-App
(`Web-App/src/account/deviceAuth/compareCode.ts`) und App (`core-model/.../trust/CompareCode.kt`)
daraus rechnen müssen. Beide Suiten lesen dieselbe Datei (`test/devices/pairing-compare-code.test.js`,
`CompareCodeTest`); das Sicherheitsniveau steht in `Android-App/docs/SECURITY.md`.

## `server-proof.json` — der Nachweis des Servers

Fälle aus einem App-Token, der Anfrage nach einem Nachweis (`id`, `nonce`) und der Antwort, die der Server für seine
Adresse und seinen Schlüssel geben (`Web-App/db/migrations/0282-server-proof.sql`) und die App annehmen muss
(`core-security/.../ServerProof.kt`). Beide Suiten lesen dieselbe Datei (`test/devices/server-proof-db.test.js`,
`ServerProofTest`); das Protokoll steht in `docs/SICHERHEIT.md`, „Der Server weist sich selbst aus“.

## `password-rule.json` — die Mindestlänge eines Passworts

Der Server lehnt ein kürzeres Passwort ab (`password_too_short`), Web-Formulare und App
sagen die Länge vor dem Absenden. `Web-App/scripts/generate/generate-password-rule.js` erzeugt daraus
`Web-App/src/account/credentials/passwordLength.ts`, `Web-App/public/password-rule.js` und
`Android-App/core-model/.../model/util/PasswordRule.kt` (läuft bei `npm run build`); beide
CI-Läufe prüfen mit `--check`.

## `app-interface.json` — die Kette des API-Vertrags

Der Vertrag zwischen Server und App hat genau eine Quelle: die zod-Schemas in
`Web-App/src/contract/`. Alles andere ist daraus erzeugt, von **einem** Befehl:

```
npm run contract          (im Ordner Web-App, scripts/generate/contract.js)

Web-App/src/contract/*.ts (zod, von Hand)
   └─→ Web-App/docs/openapi-v2.json
          ├─→ Web-App/frontend-types/contract.d.ts        (Typen der Oberfläche)
          └─→ Android-App/core-contract/src/main/java/…/Contract*.kt
              Android-App/core-contract/src/testFixtures/…/ContractSamples.kt

          + Android-App/tools/contract/app-api.json  (welche Routen die App ruft, Name und Kotlin-Parameter)
              ├─→ Android-App/core-data-remote/…/dataremote/api/*Api.kt   (Retrofit-Schnittstellen)
              └─→ shared/app-interface.json   (Routen, Abfrageparameter und Körperfelder der App)
```

Die App bekommt Leitungstypen und Schnittstellen, ohne sie abzuschreiben; von Hand
steht nur die Routenliste, und der Erzeuger lehnt Routen und Parameter ab, die der
Vertrag nicht kennt. Die Web-Suite prüft den Server gegen `app-interface.json` (`Web-App/test/contract/app-interface.test.js`,
`contract-read-db.test.js`, `contract-write-db.test.js`), ohne Kotlin zu lesen.

Die Erzeugnisse liegen im Baum, weil der Android-Build kein Node kennt. **Nicht
von Hand ändern**: Die Web-CI ruft `npm run contract` und ist rot, sobald danach
`git diff` etwas zeigt; der Android-Lauf vergleicht die Schnittstellen mit dem
Erzeugten (`Android-App/tools/contract/contract-kotlin.test.js`).

## `api-usage.json` — welche App welche Route ruft

Beide Apps sollen dieselbe Schnittstelle nutzen. `Web-App/scripts/generate/contract-usage.js` liest
dafür den Code beider Seiten (die `api()`-, `apiRaw()`-, `stream()`- und `fetch()`-Aufrufe und
Links der Web-Oberfläche samt `generic/guest-api.js`; `app-api.json` und `ApiAddresses` der App,
jede Funktion nur, wenn Kotlin sie aufruft) und schreibt je Route, für wen sie ist (`owner`/`guest`),
wer sie laut Vertrag ruft (`clients`) und wer sie wirklich ruft (`used_by`).

Ohne `clients` ist eine Route für beide Apps. Wer nur eine App bedient, sagt im Vertrag warum
(`clients: CALLERS.webAdministration`, `CALLERS.appDevice` …, `Web-App/src/contract/base.ts`);
`ops` steht für Überwachung und Skripte des Betreibers. Eine Route, die nur noch ältere Apps rufen,
trägt `deprecated` mit dem Ersatz und dem Ende. `npm run contract` (und im Android-Lauf
`node scripts/generate/contract-usage.js --check`) wird rot, wenn eine App eine Route ruft, die nicht für
sie ist, eine Route für beide nur von einer gerufen wird, niemand eine nicht veraltete Route ruft
oder eine App eine veraltete Route ruft.

## `idempotency.json` — wie lange der Server einen Schlüssel hält

Die App wiederholt eine Änderung aus dem Offline-Ausgang mit demselben
`Idempotency-Key`; der Server liefert dafür die gespeicherte Antwort, solange er
den Schlüssel noch kennt. `keyExpiryHours` ist diese Frist. Die Web-Suite hält
`EXPIRY_HOURS` daran (`Web-App/test/security/idempotency-db.test.js`), die App rechnet ihre
längste Versuchsdauer aus `MAX_ATTEMPTS` und Backoff nach und verlangt, dass sie
kürzer ist (`OutboxRetryWindowTest`). Mehr: `Android-App/docs/outbox.md`.
