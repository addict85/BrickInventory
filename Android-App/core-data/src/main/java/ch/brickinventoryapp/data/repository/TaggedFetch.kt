package ch.brickinventoryapp.data.repository

import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Domain
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.adoptSince
import retrofit2.Response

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
): Outcome<Unit> = takenOver(domain) { before, since ->
    val held = tags.of(domain, before).orEmpty()
    when (val first = probe(held, retry, page)) {
        is Outcome.Failure -> first
        is Outcome.Success -> {
            val changed = first.data
            if (changed == null) {
                if (area() == before) tags.confirmUnchanged(domain, before)
                Outcome.Success(true)
            } else {
                wholeTagged(domain, list, total, retry, changed, page).mapData { l ->
                    area() != before || adoptSince(since, domain, l.rows, before, l.tags)
                }
            }
        }
    }
}

/** All rows of a list with the tags of its pages; null where a page carried none (an older server). */
private class TaggedList<T>(val rows: List<T>, val tags: List<String>?)

/** The list whole; [changed] is the page the probing ended on, used again if it is the first. */
private suspend fun <R, T : Any> wholeTagged(
    domain: Domain<T>,
    list: (R) -> List<T>,
    total: (R) -> Int,
    retry: RetryPolicy,
    changed: TaggedPage<R>,
    page: suspend (number: Int, tag: String?) -> Response<R>,
): Outcome<TaggedList<T>> {
    val all = LinkedHashMap<String, T>()
    val pageTags = ArrayList<String?>()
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
        pageTags += p.tag
        if (rows.isEmpty() || all.size >= total(p.body)) break
        number++
    }
    // A page without a tag (an older server) leaves none: the next refresh asks without a condition.
    return Outcome.Success(TaggedList(all.values.toList(), pageTags.takeIf { null !in it }?.filterNotNull()))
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
