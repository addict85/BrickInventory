# ADR 0005: Trash kinds `teil` and `figur` become English, in three steps

*[Deutsch](0005-trash-kinds-english.de.md) · English*

**Status:** steps 1 and 2 implemented, step 3 open. **Scope:** `trash.type`,
`src/inventory/trash/trash.ts`, `src/contract/inventory.ts`, app `TrashMappings.kt`.

The trash stores the kind of an entry as `set`, `teil` or `figur`
(column `trash.type`, CHECK in the database), and the published app
(android-v2026.11.30) compares these values (`TrashMappings.kt`). They become English
in three steps; stored rows stay valid in every step.

1. **Server (implemented, API version 2):** the contract knows both spellings
   (`TrashKind` in `src/contract/inventory.ts`). The server answers with `part`
   and `minifig` if the client sends `X-App-Api` from `ENGLISH_TRASH_KINDS_FROM` (3)
   on, otherwise with the stored values (`kindForClient()` in
   `src/inventory/trash/trash.ts`, `GET /api/v2/trash` and restoring).
   The interface understands both (`ICON` in `public/js/components/trash.js`).
   Checked: `test/collection/trash-kinds-db.test.js`.
2. **App (implemented, next app version):** the app reads both spellings
   (`TRASH_KINDS` in `TrashMappings.kt`, checked in `TrashLabelTest`) and sends
   `X-App-Api: 3` (`APP_API_VERSION` in `ApiVersion.kt`); from then on it receives English.
   With a server that still reports API version 2 it keeps working: it measures the hint
   “server too old” against `SERVER_API_MIN` (2), not against its own version
   (`ApiVersionTest`).
3. **Open: when `API_MIN_APP` rises to 3** (the version from step 2 is
   published and the oldest that may still work): `kindForClient()`
   always answers in English, also to the browser; `teil` and `figur` drop out of the
   contract. A migration then rewrites `trash.type` and replaces the CHECK;
   until then the server only translates on the wire. Because entries expire after 30 days,
   it only affects the rows of the last month.
