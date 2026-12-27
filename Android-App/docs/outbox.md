# Offline outbox

*[Deutsch](outbox.de.md) · English*

How the app accepts changes without a network and later brings them to the server. Code:
`core-offline` (`OutboxQueue`, `Outbox`, Room table `outbox`), `core-data-sync`
(`Reconcile`, `ServerSender`, `OutboxWorker`; it shares the requests and the classification of the response
`SendOutcome` with the repositories in `core-data`), hints in `core-state`
(`OutboxNotifier`).

## Accepting

- A change (`Editing`: quantity, new set/part/figure, edit, delete,
  wanted list) is queued with `OutboxQueue.buffer()` and **applied locally
  at once**, both under the lock of the affected list and in one Room transaction: whoever reads the list, or
  restarts after a process death, sees both or neither.
- **Online** the edit goes out directly, but first it lies in the outbox with the mark `direct` (version 9): it counts
  nowhere and is not sent, and goes with the server's answer. Without an answer it becomes an ordinary waiting item. If
  the process dies during the attempt, the next start or sign-in does that (`recoverAttempts`). A session that
  ends during the attempt (401) counts as no answer. Checked: `WriteOutlivesScreenTest`.
- The outbox belongs to a scope (account on a server). Without a sign-in there is
  no scope, and then nothing is accepted. When a session expires, the unsent edits stay under their account's scope;
  another account neither sees nor sends them, and they go out once the same account signs in again. Signing out by
  hand first tries to send, then names the number and gives them up with “Sign out anyway”.
- What is stored is the own form (`InitialForm`), never the server request; an
  incompatible change of the format gets a new version next to it
  (INVARIANTS.md, “Offline store”).

## Order

- Sending happens in the order of queueing (`ORDER BY id`), per scope and
  **per entry** (`orderKey`: list and set, part or figure number): changes
  of the same entry never arrive in a different order.
- If the server answers “later” for an item (no network, timeout,
  5xx, 401, 408, 429), it stays, and the items **of the same entry**
  behind it wait; changes of other entries go on. Otherwise “quantity −1” could
  arrive before “create set”, but a hanging item no longer holds up the whole
  outbox for up to 58 hours. Two “later” answers for different entries in a row
  (sent singly) or a completely failed batch end the run: then
  the network or the server is gone, not one entry.
- **Batch:** the first waiting item of every entry goes out together in one request
  (`POST /api/v2/outbox/batch`, at most 50). Every item there carries the
  single request it stands for (method, path including query, body, `If-Match`) and
  its own idempotency key; the server checks and executes it like the single request
  and answers per item with status and body (`routes/api/outbox.ts`,
  `src/idempotency/http/batch.ts`). The
  next item of the same entry follows in the next request, after the
  previous one has passed on its new version. An older server without the route
  (404) receives the items one by one, as the same request (`batchItem`, one mapping for both). That it equals the
  one the repository makes online is checked for every kind of edit by `OutboxRequestTest`; otherwise the server would
  not recognise a repetition. Also checked: `OutboxBatchTest`, `BatchItemsTest`,
  `Web-App/test/parts/outbox-batch-db.test.js`.
- A run holds a lock: worker and app never send the same item twice.
  “Discard”, “Retry” and giving up a held item take
  the lock of the outbox steps, never that of the network call.
- The transition direct → buffered also keeps the order: write operations of a
  store run one after the other (`OfflineStore.serialized`). The check “is
  anything waiting?”, reading the base row including the version, the direct attempt and the
  eventual buffering happen in one go. A second write waits until
  the first has arrived or is queued; it does not overtake it and does not send
  the same version again (otherwise the app would hold a conflict against its own
  change). Checked: `DirectWriteOrderTest`.
- **What a set lacks** (`Editing.SetMissing`, `PUT /sets/{n}/missing-parts`) goes out as the whole list, so only the
  newest one of a set waits: queueing it takes older ones of the same set out of the outbox and out of “Not applied”,
  and an answer to one replaced meanwhile keeps nothing of it. Of two devices the last writer wins. No stored list shows
  it; the set detail counts what waits here (`MissingPartsRepository.observeUnsent`). A 404 (the set is gone, or an older
  server) counts as arrived. A batch holds at most about 2,000 rows of such lists, because the server reads
  256 KB per request (`inOneBatch`). Checked: `OutboxStepsTest`, `MissingPartsRepositoryTest`, `OutboxBatchTest`.
- **When:** a change and the app start schedule a run. One that waits in backoff (up to five hours) is replaced by it, a
  running one is followed by it. “Send now” in the bar sends at once (`OutboxState.sendNow`); that and the first run of
  a job do not count as an attempt. Checked: `OutboxPlanTest`.
- Before every send the run checks whether the scope is still the same: after an
  account change the item would otherwise go out under the foreign token. The requests also carry the session
  they belong to (`SessionBound`): if the account changes between that check and the send, the network guard refuses them.
  Checked: `ReconcileSendTest`, `SessionBoundTest`.
- Checked: `ReconcileOnRoomTest` (“random edits reach a fake server in order, each
  once”) plays, per seed, random changes against a server that randomly says
  “later”, “accepted” or “accepted, response lost”.

## Conflicts

The server is the source of truth; the app does not calculate against it.

- **Accepted** (2xx, also without a body): the item leaves the outbox. The local
  row already shows the change; it only takes over what the server knows about it
  (`ServerSender.adoptAccepted`): the new version for edits, the server row
  of the set for quantities, nothing for deletions. A new entry (part, figure,
  wanted list), whose name, image and prices only the server knows, reloads its list. So does an edit whose row no
  longer carries the version it was made on: a refresh came in between. In both cases the list's tags go first, because
  that refresh may have laid the edit over a list that already held it. Checked: `RefreshBeforeAcceptTest`.
  If the server creates a new set, the same step remembers its number
  (`CreatedSet`, in `stock` like the discarded hints); afterwards the
  server row replaces the local tile, and only then is the entry forgotten. If the
  process dies in between, the next run does that first. Checked:
  `ReconcileAfterDeathTest`.
- **Rejected** (4xx except 401/408/429, or `success: false`): retrying changes
  nothing. The item is **discarded** (`discarded`, see below), and the local
  list is reloaded from the server — the local effect disappears with it.
- **Deleting** an entry that the server does not know (any more) (404) counts as
  accepted: the goal “gone” is reached.
- Two devices change the same thing: quantities are deltas (`quantity_delta`), they add up
  on the server. For fields (price, condition, BrickLink number) and the deletion of
  manual parts and figures **optimistic concurrency** applies:
  - The lists carry `version` per entry (server: migration 0147, a sequence,
    advanced by triggers at every change of the entry and its acquisitions).
  - When queued, the change remembers the version it was made on
    (`Editing.base`) and sends it as `If-Match`. If an own change goes
    through, the following ones of the same entry get the new version from the
    response (`Outbox.accept`) — the own change is no conflict. Removing
    the accepted item and switching the successors are **one** step (one
    Room transaction): a process death in between would leave the successors on the old
    version.
  - The server rejects with **409 `edit_conflict`** if the version is outdated
    **and** the change would overwrite something that now looks different; a
    positive delta alone keeps adding up. The body carries under `current` the
    entry as the list shows it.
  - The app does not discard a conflict, but **holds** it (Room table
    `outbox_held`, version 5) and reloads the list. The bar “Not applied”
    opens the list with “View server state” (server and own values of the
    changed fields), “Apply my change anyway” (queued anew on the
    server's version, with a new key) and “Discard”. Queueing again
    (`Outbox.requeue`) takes out the held item and queues it in
    **one** transaction, under the lock of the list including local application:
    after a process death it is either still under “Not applied” or in the
    outbox, never in neither. Checked: `OutboxStepsTest`.
  - The direct attempt (online, nothing waiting) holds a conflict in the same way
    (`directWithPrecondition`) and reloads the list; the message comes once, from the
    `OutboxNotifier`, not additionally from the screen. If it goes through, the
    local row takes over the version of the response, otherwise the next change
    would collide with it.
  - Without `If-Match` (older apps) the following still applies: whoever arrives last wins. The
    web interface sends `If-Match` since it knows the version.
- A rejection that a later attempt can overcome (403, 409, 423, or never
  judged after `MAX_ATTEMPTS`) is additionally held and offers “Retry”.
  An item that is too old for its key is held without sending
  (see “Idempotency key”).

## Reconciling lists

- The app fetches the six offline lists (sets, wanted list, parts, manual parts, figures, manual
  figures) conditionally (`refreshTagged`): every page goes out with the ETag
  from which the stored list was built (Room table `stock_tag`, version 8).
  If all pages answer 304, the list stays untouched, only the state (“Offline – as
  of …”) moves forward. Every page carries the total count, so a grown stock
  changes every day.
- A refresh lays the waiting edits over the server's list again, but a step only over a row still on the edit's
  version: on a newer one the server may already have booked it.
- If an item leaves the outbox **without** acceptance (conflict, rejection, discarded, too
  old, unreadable), the local list still carries its effect, which the server never had.
  Then the app forgets the tags of this list (`ListTags.forget`), and the next reconciliation
  fetches it completely instead of hearing “unchanged”.

## Discarded (`discarded`)

- First the hint is stored (`rememberDiscarded`: target, message of the
  server, HTTP code), then the item is removed: if the process dies in between,
  the hint stays.
- An item that got “later” 20 times (`MAX_ATTEMPTS`, with WorkManager's backoff
  at most about 58 hours) is discarded as well.
- An unreadable item (old or broken format) is reported as
  discarded at the next run (`DiscardedItem.unreadable`), never silently deleted and never a blocker.
  The same applies to an unreadable held item that is taken out.
- If the message queue is full, the hint waits until another message
  has been cleared instead of getting lost (`MessageChannel.offer`).
- The app shows every discarded item once (`OutboxNotifier`); after
  acknowledging (`acknowledgeDiscarded`) it is gone.

## Idempotency key

- The key is created **before** the first attempt (`OutboxQueue.newKey()`), also
  for a direct attempt that then ends up in the outbox: direct attempt and
  retry carry the same one.
- Every retry sends the same key (header `Idempotency-Key`). The
  server (`Web-App/src/idempotency`) delivers for a known key the
  stored response (`Idempotent-Replay: true`) without a second effect; the same
  key with different content is a 422. Checked end to end in
  `Web-App/test/security/idempotency-replay-db.test.js`.
- Lifetime: the server keeps keys for **72 hours** (`EXPIRY_HOURS`), the app
  tries for at most about 58 hours (`MAX_ATTEMPTS` runs, backoff from
  `OutboxWorker.BACKOFF_SECONDS`, doubled up to WorkManager's upper limit).
  Every retry therefore still meets the stored key. Both values
  depend on `shared/idempotency.json`: `Web-App/test/security/idempotency-db.test.js` holds
  `EXPIRY_HOURS` to it, `OutboxRetryWindowTest` recalculates the app's retry duration
  and requires it to be shorter. Whoever raises `MAX_ATTEMPTS` or the backoff
  sees red there and first raises the value in `shared/`.
- Attempts alone are not enough: time in which WorkManager does not run at all (no
  network, standby bucket, locked device) counts no attempt. Therefore
  `Reconcile` also measures the **age** of the item before every send (`now - created` on
  the clock of the store that dated it). If it is older than `keyExpiryHours` minus
  `Reconcile.SAFETY_HOURS` (6 hours of reserve for clock deviation and slow
  sending), it no longer goes out but is **held** (`HeldItem.expired`).
  The list “Not applied” shows it as “too old, please check” with “Send as a new
  change” (queued anew with a new key and a new date) and
  “Discard”. The value comes from `shared/idempotency.json` as
  `BuildConfig.IDEMPOTENCY_KEY_EXPIRY_HOURS` (`core-data-sync/build.gradle.kts`).
  In Room the mark lies in the column `message` (`EXPIRED_MARK`), without a new
  schema version. Checked: `OutboxKeyExpiryTest` (a 73-hour-old item is
  held, not sent).
