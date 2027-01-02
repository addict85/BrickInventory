package ch.brickinventoryapp.data.repository

import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Domain
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.OfflineStore.Effect
import ch.brickinventoryapp.offline.adoptSince
import ch.brickinventoryapp.offline.adoptions
import ch.brickinventoryapp.offline.applySent
import ch.brickinventoryapp.offline.recoverAttempts
import ch.brickinventoryapp.offline.serialized
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json

/*
 * What the repositories need in common, as functions instead of a base class: a repository gets the store
 * only if it has an offline stock. A default in the constructor would silently give the others a store whose
 * outbox is never sent.
 */

/**
 * Fetch a paging list completely into the store, page by page; the store
 * is shown. Writing happens only after the last page, otherwise the list would shrink
 * to page 1 in between; if the account changes meanwhile, nothing is stored.
 */
public suspend fun <R, T : Any> OfflineStore.refreshPaged(
    domain: Domain<T>,
    list: (R) -> List<T>,
    total: (R) -> Int,
    retry: RetryPolicy,
    page: suspend (number: Int) -> Outcome<R>,
): Outcome<Unit> = takenOver(domain) { before, since ->
    allPages(list, domain.key, total, retry, page).mapData { area() != before || adoptSince(since, domain, it, before) }
}

/** All pages of a paging response, each with the [retry]; for duplicate keys the later one wins. */
public suspend fun <R, T> allPages(
    list: (R) -> List<T>,
    key: (T) -> String,
    total: (R) -> Int,
    retry: RetryPolicy,
    page: suspend (number: Int) -> Outcome<R>,
): Outcome<List<T>> {
    val all = LinkedHashMap<String, T>()
    for (number in 1..MAX_PAGES) {
        val r = retry.retry { page(number) }
        if (r is Outcome.Failure) return r
        val response = (r as Outcome.Success).data
        val newValue = list(response)
        newValue.forEach { all[key(it)] = it }
        if (newValue.isEmpty() || all.size >= total(response)) break
    }
    return Outcome.Success(all.values.toList())
}

/** Upper limit for [allPages] in case the server names a wrong total. */
internal const val MAX_PAGES = 500

/**
 * Write with an outbox: online directly, otherwise (or when something already waits, to keep the order) buffered and
 * applied locally. Both attempts carry the same Idempotency-Key, so a lost response does not make the server act twice.
 * One write at a time ([serialized]): a direct attempt still running counts as waiting for the next. The edit is on
 * the device before the attempt starts, so neither leaving the screen nor the end of the process loses it. [reload]
 * fetches the list where the stored one cannot be brought up to date alone ([adoptSent]).
 */
public suspend fun <T> OfflineStore.write(
    editing: Editing,
    spare: () -> T,
    reload: suspend () -> Outcome<Unit>,
    direct: suspend (key: String) -> Outcome<T>,
): Outcome<T> = serialized {
    recoverAttempts()
    val key = queue.newKey()
    if (queue.waiting() && queue.buffer(editing, key)) return@serialized Outcome.Success(spare(), buffered = true)
    val before = area()
    val attempt = attempts.begin(editing, key)
    val adoptions = before?.let { adoptions(it, editing.kind) } ?: 0L
    val r = direct(key)
    if (before == null || attempt == null) return@serialized r
    if (r is Outcome.Failure && r.mayStillArrive) {
        // Signed out meanwhile, the edit stays kept for that account; the screen it belonged to is gone.
        return@serialized if (attempts.waits(attempt, editing, before)) Outcome.Success(spare(), buffered = true) else r
    }
    if (r is Outcome.Success && area() == before) adoptSent(editing, before, adoptions, reload)
    attempts.arrived(attempt)
    r
}

/**
 * The server has [editing]. The list is fetched when a refresh came in during the attempt and may already hold it, and
 * after a new part or figure: only the server knows its name, and its version where it went onto an entry already there.
 */
private suspend fun OfflineStore.adoptSent(editing: Editing, area: String, adoptions: Long, reload: suspend () -> Outcome<Unit>) {
    val applied = applySent(editing, area, adoptions)
    if (!applied || editing is Editing.RecordPart || editing is Editing.RecordFigure) reload()
}

/** Unreached, or a session that ended meanwhile: the server has not judged the edit, so it is kept for the next attempt. */
private val Outcome.Failure.mayStillArrive: Boolean
    get() = transient || this is Outcome.Failure.Rejected

/**
 * Writing that only works online: what succeeds updates the store via [effect]
 * (null = the response reports no success). The list thus stays the only
 * source; nobody has to call „please reload“ afterwards. Not cancelled once called: leaving the
 * screen must not take back a change already entered. [reload] is for entries with a version the response does not
 * name: with the old one the person's next edit would collide with this one.
 */
public suspend fun <T> OfflineStore.caughtUp(
    effect: (T) -> Effect?,
    reload: (suspend () -> Outcome<Unit>)? = null,
    call: suspend () -> Outcome<T>,
): Outcome<T> = withContext(NonCancellable) {
    val before = area()
    val r = call()
    if (r is Outcome.Success) {
        effect(r.data)?.let {
            applyInSameArea(it, before)
            reload?.invoke()
        }
    }
    r
}

/** If the account changed during the call, the response does not belong in the new store. */
private suspend fun OfflineStore.applyInSameArea(w: Effect, before: String?) {
    val b = area() ?: return
    if (b == before) applyChange(w, b)
}

/**
 * Fetch a single response (key figures, catalog metadata, valuation) into the store; the screens
 * read the store, not this result. Only a success replaces the row, so an error leaves the last
 * state visible and the caller only reports it. [keepOthers]: one row of a keyed compartment.
 */
public suspend fun <T : Any> OfflineStore.refreshSingle(
    domain: Domain<T>,
    keepOthers: Boolean = false,
    call: suspend () -> Outcome<T?>,
): Outcome<Unit> {
    val before = area() ?: return Outcome.Success(Unit)
    val fresh = call()
    // A response of the previous account does not belong in the new one's store.
    if (fresh is Outcome.Success && area() == before) {
        fresh.data?.let { if (keepOthers) adoptOne(domain, it, before) else adopt(domain, listOf(it), before) }
    }
    return fresh.withoutContent()
}

/** Like [refreshSingle] for a list fetched in one response: only a success replaces the stored rows. */
public suspend fun <T : Any> OfflineStore.refreshList(domain: Domain<T>, call: suspend () -> Outcome<List<T>>): Outcome<Unit> =
    takenOver(domain) { before, since -> call().mapData { area() != before || adoptSince(since, domain, it, before) } }

/** Map the rows of a flow from the store; state and discarded rows stay. */
public fun <T, R> Flow<Local<T>>.mapData(f: (T) -> R): Flow<Local<R>> =
    map { l -> Local(l.list.map(f), l.state, l.discarded) }

/**
 * [raw] as [T], or null if it is no such JSON. Narrower than runCatching: kotlinx.serialization
 * reports bad input as IllegalArgumentException (SerializationException is one), anything else
 * is a bug and must surface.
 */
public inline fun <reified T> decodeOrNull(json: Json, raw: String): T? =
    try { json.decodeFromString<T>(raw) } catch (_: IllegalArgumentException) { null }
