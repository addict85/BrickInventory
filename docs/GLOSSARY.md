# Glossary

German terms you meet in the docs, commit messages and user interface, with the English term the
code uses. Sources: the code glossaries of the [web app](../Web-App/docs/glossary.md) and the
[Android app](../Android-App/docs/glossary.md), and the [UI glossary](ui-glossary.md) (which words
both apps show in de/en/fr/it). A new concept gets a row in the code glossary before it gets a name
in the code.

## Domain

| German | English (code) | Meaning |
| --- | --- | --- |
| Sammlung | collection | Everything an account owns |
| Bestand | holding (web) / stock (Android) | What an account owns: sets, parts, minifigures |
| Vorrat (eines Lagerorts) | stock | Quantity at one storage location |
| Set | set | One set number in the collection, however many boxes |
| Exemplar | copy | One box of a set ("3 Sets · 5 Exemplare") |
| Setnummer | set number (`set_number`) | e.g. `75192-1` |
| Anzahl | quantity | Of a set or an acquisition; not "Menge" |
| Teil, Teilezahl | part, pieces | A Rebrickable element; pieces = part count of a set |
| Ersatzteil | spare part | BrickLink spare part |
| Minifigur, Figur | minifig(ure) | |
| Anleitung | instruction (PDF) | Building instructions |
| Bauliste | parts list | |
| Lagerort | storage (location) | Where an item is kept; table `storage_locations` |
| Zustand (N/U) | condition | New or used |
| Erfassung, erfassen | acquisition, entry | Adding an item (purchase, scan, typing) |
| Hinzugefügt am | added at (`added_at`) | Day an item was added to the account |
| Importlauf | import run (`run_id`) | One CSV import, can be undone |
| Merkliste, Merkposten | wanted list, wanted item | Sets an account wants |
| Kaufpreis | purchase price | What one copy cost |
| Marktpreis | market price | Price of **one** piece at the chosen price service |
| Marktwert | market value | **Sum** of market prices over all copies |
| Bewertung | valuation | Market value of the stock |
| Gewinn / Verlust (G/V) | profit / loss (P/L) | Market price minus purchase price |
| Preisalarm | price alert | Notification when a price crosses a threshold |
| Gutschein, Guthaben | voucher, balance | LEGO gift card and its balance |
| Entwertung | redemption | Two-step use of a voucher |
| Währung | currency | |
| Papierkorb | trash | Restorable deletions |
| Haushalt | household | Accounts that share their collection |
| Haupt-/Unterkonto | main / sub account | |
| Freigabe | share | Read-only access for a guest |
| Gast | guest | Someone viewing a share |
| Blickfeld | scope | Own account or household |

## Accounts and security

| German | English (code) | Meaning |
| --- | --- | --- |
| Konto | account | A user of the server (the person is the user; `users` is the table) |
| Verwalter, Verwaltung | admin, management | Instance administrator |
| Administrator | administrator | Who runs the server (UI word) |
| Anmeldung / Abmeldung | login / logout | UI says "Sign in / out" |
| Sitzung, Keks | session, cookie | Browser session |
| Zugang | access | A token or session that grants access |
| Zweiter Faktor | second factor | TOTP or passkey; not "2FA" in code |
| Wiederherstellungscode | recovery code | |
| Step-up, Bestätigung | step-up | Fresh confirmation before a permanent change |
| Gerät, Geräteschlüssel | device, device key | Keystore key of the Android app |
| Anfrageschlüssel, Anfragebeweis | request key, request proof | Signature of each app request |
| Koppeln, Kopplung | pair, pairing | Connecting the app via QR code |
| Vergleichscode | comparison code | Short code to confirm a pairing |
| Schrittfreigabe, Schrittschutz | step approval, step guard | Confirming a sensitive step with the device key |
| Gerätesperre, App-Sperre | device lock, app lock | |
| strenge Sperre | strict lock | Keys usable only after device authentication |
| Tresor | vault | Keystore-backed encryption |
| Ablage | store | Small persistent storage on the device |
| Datenschlüssel | data key | Server key that encrypts secrets and backups |
| Zeilenschutz | row security (RLS) | PostgreSQL row level security |
| Kontonachweis | account proof | `prove_account` / `assert_account` |
| Systemrahmen, Auftragsrahmen | system frame, job frame | Context for cross-account work |
| Drossel, Kontingent, Takt | throttle, quota, tick | Rate limits |
| Bot-Schutz | bot protection | lego.com refusing automated requests |

## Technology and process

| German | English (code) | Meaning |
| --- | --- | --- |
| Auftrag, Auftragsart, Auftragsstatus | job, job kind, job status | Background job in the jobs process |
| Ausgang | outbox | App queue of edits not yet sent; never "exit" |
| Bearbeitung | edit | One queued change in the outbox |
| Abgleich | reconciliation | Matching local and server state |
| Bereich | area | Web: a domain module under `src/`; Android: the local data compartment of one server and account |
| Vertrag | contract | The API contract (Zod → OpenAPI → Kotlin) |
| Nutzlast | payload | |
| Ansicht, Abbildung | view, mapping | Android UI model and its mapping function |
| Sicht (Datenbank) | view | Database view |
| Zustand (Lauf, Auftrag, Bildschirm) | state | Not "condition" |
| Uhr | clock | `clock.now()` |
| Nachladen | reload | |
| Nachlauf | follow-up run | |
| Protokoll | log | |
| Einstellungen | settings | Config is the environment (`config()`) |
| Fassung | release, version | e.g. "Nächste Fassung" = next release |
| Ausweichweg, Ausweichname | fallback, fallback name | Compatibility path for older versions (`compat.json`) |
| Brechende Schritte | breaking steps | What an operator must do on update |
| Stichtag | cut-off | Oldest migration an update starts from |
| Sicherung | backup | |
| Betreiber, Betrieb | operator, operation | Who runs the server; running it |
| Gegenprobe | counter-check | Deliberate break that turned a test red; named in the test header |
| Bildschirmfoto | screenshot | Reference image of a screen |
| Restrisiko, bewusst getragen | residual risk, accepted | Documented in `docs/SECURITY-DESIGN.md` |
| Prüfung, Prüfende | review, reviewers | `docs/REVIEW-GUIDE.md` is the reviewer guide |

## File names that are German

The German versions keep the old names next to the English main version: `docs/SICHERHEIT.md`
(security model, English `docs/SECURITY-DESIGN.md`), `docs/PRUEFUNG.md` (reviewer guide, English
`docs/REVIEW-GUIDE.md`), `Android-App/INVARIANTEN.md` (invariants, English `Android-App/INVARIANTS.md`),
every other German version as `<name>.de.md`. Anchors in `Web-App/docs/ops/UPGRADE.md` such as
"Ausweichnamen" (fallback names). Stored values and wire values of older clients stay German by
design ([ADR 0004](../Web-App/docs/adr/0004-german-names-that-stay.md)).
