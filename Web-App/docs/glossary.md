# Glossary

One English term per concept in the server code, the database and the API v2.
The German term is what users see in the interface (and what older code and
migrations before 0127 still say). The words both apps show users, in all four
languages, are in `docs/ui-glossary.md`.

| Concept (German, UI) | Code / DB / API v2 | Not |
|---|---|---|
| Auftrag | job | task, order |
| Auftragsart | job kind (`jobKind`, `jobs.ts` des Bereichs, `JobKindRegistration`; column `jobs.type`) | job type, art, login |
| Satz aus Codes (Kachel, Fortschritt) | text part (`TextPart`: `code`, `values`) | hint, label text |
| Auftragsstatus | job status (`src/jobQueue`) | state |
| Erfassung | acquisition | entry, purchase |
| Bestand | holding (what an account owns) | stock, inventory |
| Vorrat (eines Lagerorts) | stock | holding |
| Lagerort | storage (location); table `storage_locations` | location, place |
| Zustand (N/U) | condition | state |
| Zustand (Lauf, Auftrag, Einrichtung) | state | condition |
| Merkliste / Merkposten | wanted list / wanted item | wishlist, notes |
| Gutschein / Guthaben | voucher / balance | gift card, credit |
| Haushalt | household | family |
| Haupt-/Unterkonto | main account / sub account | parent, child |
| Konto | account | user (a user is the person; `users` is the table) |
| Verwalter / Verwaltung | admin / management | administrator, manager |
| Kaufpreis | purchase price | cost, buy price |
| Marktpreis | market price | value |
| Währung | currency | |
| Figur | minifig | figure |
| Teil | part | piece (pieces = Teilezahl eines Sets) |
| Anleitung | instruction (PDF) | manual |
| Papierkorb | trash | bin, recycle |
| Sitzung / Keks | session / cookie | |
| Zweiter Faktor | second factor | 2FA, MFA |
| Gerät / Geräteschlüssel | device / device key | |
| Kopplung (QR) | pairing | linking |
| Zugang | access | login |
| Sicht (Datenbank) | view | |
| Blickfeld | scope (own account or household) | view, field of view |
| Zeilenschutz | row security (RLS) | row protection |
| Systemrahmen / Auftragsrahmen | system frame / job frame | context |
| Drossel / Kontingent / Takt | throttle / quota / tick | brake, limit |
| Vertrag (API) | contract | |
| Nutzlast | payload | |
| Uhr | clock (`clock.now()`) | time |
| Fortschritt (`erledigt`/`gesamt`) | progress (`done`/`total`) | |
| Nachladen | reload | refetch |
| Nachlauf | follow-up (run) | afterrun |
| Protokoll | log | protocol |
| Einstellungen | settings | config (config = environment, `config()`) |
| Setnummer (Feld und Fehlermeldung gleich) | set number (`set_number`) | Set (Nummer oder Name), Nummer |
| Anzahl (eines Sets, einer Erfassung) | quantity | Menge, Stückzahl |
| Hinzugefügt am (Tag der Erfassung im Konto) | added at (`added_at`) | Erfasst am, Kaufdatum |
| Importlauf (CSV, rückgängig machbar) | import run (`run_id`) | batch, job |
| Sperre (Datenbank, Platz) | lock, slot: claim, try, release | receipt, attempt, give free, approval |
| Drossel (Anmeldung, Code) | throttle | brake |
| Freigabe (eines Schritts, einer Anmeldung) | approval | release (= give a lock back; version of the app) |
| Preisalarm | price alert (`triggered`) | alarm, resolve |
| Tag (Kalender) | day | tag (= ETag, git tag, HTML tag) |
| fremd (anderes Konto) | foreign | external |
| extern (anderer Dienst) | external | foreign |
| Fächer eines Bereichs (Caches, Sperrverbindungen) | compartment (`Compartments.slot()`) | global state |

Context letters

One letter stands for one thing, so the thousands of places that pass it on stay short. Anything
else gets a word.

| Letter | Holds |
|---|---|
| `k` | the context of the own area (`SetsContext`, …): bound repositories, services of lower areas, `clock`, `config`, `transact` |
| `t` | the same context inside `k.transact(async t => …)`, bound to the transaction |
| `tx` | the bare database handle of a transaction (repositories, `db/`) |
| `db` | the access a repository query gets as its first parameter |
| `d` | the services handed to a route, a job or an HTTP helper |
| `a` | the dependencies an area's factory receives (`create…(a)`) |

Rules

- Identifiers, file names, database objects and API v2 use the right column.
- User-facing texts stay German (`public/locales/de.js`, mails, UI error texts).
- German texts quote with «…» (Swiss usage), never „…“ or "…"; French and Italian likewise.
- A new concept gets a row here before it gets a name in the code.
