package ch.brickinventoryapp.data.repository

import ch.brickinventoryapp.data.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.network.data.api.ErrorBody
import ch.brickinventoryapp.network.util.PlaintextRejected
import ch.brickinventoryapp.offline.Domain
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.OfflineStore.Effect
import ch.brickinventoryapp.offline.serialized
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.json.Json
import retrofit2.Response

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
): Outcome<Unit> {
    val before = area() ?: return Outcome.Success(Unit)
    val r = allPages(list, domain.key, total, retry, page)
    if (r is Outcome.Failure) return r
    if (area() == before) adopt(domain, (r as Outcome.Success).data, area = before)
    return Outcome.Success(Unit)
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
private const val MAX_PAGES = 500

/**
 * Like [refreshPaged] for a list whose route answers conditionally (contract `conditional`): the pages go out
 * with the tags the stored list was built from. Every page 304 means the stored list is the server's, nothing is
 * decoded or written. Every page carries the list's total, so a grown or shrunk list changes every tag; the first
 * changed page ends the probing and the list is fetched whole without conditions (page 1 changed: from there on).
 */
public suspend fun <R, T : Any> OfflineStore.refreshTagged(
    domain: Domain<T>,
    list: (R) -> List<T>,
    total: (R) -> Int,
    retry: RetryPolicy,
    page: suspend (number: Int, tag: String?) -> Response<R>,
): Outcome<Unit> {
    val before = area() ?: return Outcome.Success(Unit)
    val held = tags(domain, before).orEmpty()
    val first = probe(held, retry, page)
    if (first is Outcome.Failure) return first
    val changed = (first as Outcome.Success).data
    if (changed == null) {
        if (area() == before) confirmUnchanged(domain, before)
        return Outcome.Success(Unit)
    }
    val all = LinkedHashMap<String, T>()
    val tags = ArrayList<String?>()
    var number = 1
    var answer: TaggedPage<R>? = changed.takeIf { it.number == 1 }
    while (number <= MAX_PAGES) {
        val p = answer ?: when (val r = retry.retry { taggedPage(number) { page(number, null) } }) {
            is Outcome.Failure -> return r
            is Outcome.Success -> r.data ?: return Outcome.Failure.EmptyResponse()
        }
        answer = null
        val rows = list(p.body)
        rows.forEach { all[domain.key(it)] = it }
        tags += p.tag
        if (rows.isEmpty() || all.size >= total(p.body)) break
        number++
    }
    // A page without a tag (an older server) leaves none: the next refresh asks without a condition.
    if (area() == before) adopt(domain, all.values.toList(), area = before, tags = tags.takeIf { null !in it }?.filterNotNull())
    return Outcome.Success(Unit)
}

/** A page as the server sent it, with the tag it named for it. */
private class TaggedPage<R>(val number: Int, val body: R, val tag: String?)

/**
 * Asks page after page with its held tag while the server answers 304. Success(null): every held page unchanged;
 * Success(page): the first page that changed (or page 1 when no tags are held), with its body.
 */
private suspend fun <R> probe(
    held: List<String>,
    retry: RetryPolicy,
    page: suspend (number: Int, tag: String?) -> Response<R>,
): Outcome<TaggedPage<R>?> {
    if (held.isEmpty()) {
        return when (val r = retry.retry { taggedPage(1) { page(1, null) } }) {
            is Outcome.Failure -> r
            is Outcome.Success -> r.data?.let { Outcome.Success(it) } ?: Outcome.Failure.EmptyResponse()
        }
    }
    for ((i, tag) in held.withIndex()) {
        val r = retry.retry { taggedPage(i + 1) { page(i + 1, tag) } }
        if (r is Outcome.Failure) return r
        (r as Outcome.Success).data?.let { return Outcome.Success(it) }
    }
    return Outcome.Success(null)
}

/** One conditional call: Success(null) for 304, otherwise the body with the ETag the server sent along. */
private suspend fun <R> taggedPage(number: Int, call: suspend () -> Response<R>): Outcome<TaggedPage<R>?> {
    var tag: String? = null
    var unchanged = false
    val r = safeCall {
        call().also {
            unchanged = it.code() == HTTP_NOT_MODIFIED
            tag = it.headers()["ETag"]?.ifBlank { null }
        }
    }
    if (unchanged) return Outcome.Success(null)
    return when (r) {
        is Outcome.Failure -> r
        is Outcome.Success -> Outcome.Success(TaggedPage(number, r.data, tag))
    }
}

private const val HTTP_NOT_MODIFIED = 304

/**
 * Write with an outbox: online directly, otherwise (or when something already waits, to keep the order) buffered and
 * applied locally. Both attempts carry the same Idempotency-Key, so a lost response does not make the server act twice.
 * One write at a time ([serialized]): a direct attempt still running counts as waiting for the next.
 */
public suspend fun <T> OfflineStore.write(
    editing: Editing,
    spare: () -> T,
    direct: suspend (key: String) -> Outcome<T>,
): Outcome<T> = serialized {
    val key = queue.newKey()
    if (queue.waiting() && queue.buffer(editing, key)) return@serialized Outcome.Success(spare(), buffered = true)
    val before = area()
    val r = direct(key)
    if (r is Outcome.Failure && r.transient && queue.buffer(editing, key)) {
        return@serialized Outcome.Success(spare(), buffered = true)
    }
    if (r is Outcome.Success) applyInSameArea(editing, before)
    r
}

/**
 * Writing that only works online: what succeeds updates the store via [effect]
 * (null = the response reports no success). The list thus stays the only
 * source; nobody has to call „please reload“ afterwards.
 */
public suspend fun <T> OfflineStore.caughtUp(
    effect: (T) -> Effect?,
    call: suspend () -> Outcome<T>,
): Outcome<T> {
    val before = area()
    val r = call()
    if (r is Outcome.Success) effect(r.data)?.let { applyInSameArea(it, before) }
    return r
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
public suspend fun <T : Any> OfflineStore.refreshList(domain: Domain<T>, call: suspend () -> Outcome<List<T>>): Outcome<Unit> {
    val before = area() ?: return Outcome.Success(Unit)
    val fresh = call()
    if (fresh is Outcome.Success && area() == before) adopt(domain, fresh.data, before)
    return fresh.withoutContent()
}

/**
 * A Retrofit response as Outcome: server message and code are kept,
 * transport errors are marked as temporary. Top-level and public because the
 * outbox (core-data-sync) and the shares (core-data-share) send with it without being a repository.
 */
@Suppress("TooGenericExceptionCaught") // The boundary: every error becomes an Outcome here.
public suspend fun <T> safeCall(call: suspend () -> Response<T>): Outcome<T> {
    return try {
        val response = call()
        if (response.isSuccessful) {
            response.body()?.let { Outcome.Success(it) }
                ?: Outcome.Failure.EmptyResponse()
        } else {
            // Sentence and code of the server: the sentence for display, the code for branching.
            // If the sentence is missing, the display formulates it by kind.
            val body = catchUnlessCancelled { ErrorBody.read(response.errorBody()?.string()) }
                .getOrElse { ErrorBody(null, null) }
            val text = body.text ?: ""
            val code = ErrorCode.from(body.code)
            if (response.code() == 401) {
                Outcome.Failure.Rejected(text, code)
            } else {
                Outcome.Failure.Server(response.code(), text, code)
            }
        }
    } catch (e: kotlinx.coroutines.CancellationException) {
        // Cancelled coroutines (e.g. search debounce replaces request) must
        // not land in the state as "network error" — pass the cancellation on.
        throw e
    } catch (_: java.net.UnknownHostException) {
        // Network is temporary by its very kind; the retry does not have to guess it
        // from the error message.
        Outcome.Failure.Network()
    } catch (_: java.net.ConnectException) {
        Outcome.Failure.Network()
    } catch (_: java.net.SocketTimeoutException) {
        Outcome.Failure.Timeout
    } catch (_: PlaintextRejected) {
        // Not temporary: a second attempt would go to http just the same.
        Outcome.Failure.Plaintext
    } catch (e: java.io.IOException) {
        // Every other IOException is a transport problem and retryable, no matter
        // which subtype OkHttp chooses. Errors when evaluating the response are
        // no IOException and pass below as Unknown.
        Outcome.Failure.Network(technical = e.message)
    } catch (e: Exception) {
        // e.message here is throughout English library text ("Socket
        // closed", "unexpected end of stream") — no sentence to a human,
        // hence only in the technical field for the log.
        Outcome.Failure.Unknown(technical = e.message)
    }
}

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
