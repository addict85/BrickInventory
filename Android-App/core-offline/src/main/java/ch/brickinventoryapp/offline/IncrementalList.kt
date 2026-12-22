package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.local.Local

/**
 * Turns each emission of a list's rows into the decoded list in [order], doing work only for the rows whose text
 * changed: they alone are parsed, and they alone are placed into the previous order by binary search. An edit of
 * one part in a list of 20,000 decodes one row and compares it about fifteen times instead of sorting them all.
 * Rows equal in [order] keep the store's order, as a stable sort of the stored list would. One per collection.
 */
internal class IncrementalList<T : Any>(
    private val domain: Domain<T>,
    private val lists: AreaLists,
    private val order: Comparator<in T>?,
) {
    /** The cache keeps a fingerprint of each row's text, not the text: both doubled the list in memory. */
    private class Known<T>(val key: String, val fingerprint: RowFingerprint, val value: T?)

    private var known: Map<String, Known<T>> = emptyMap()

    /** The readable rows in [order], with the store's order as tie-break; only kept when [order] is set. */
    private var arranged: List<Known<T>> = emptyList()

    /** Each row's place in the previous emission, to see whether the store kept the unchanged rows' order. */
    private var ranks: Map<String, Int> = emptyMap()

    fun next(l: Local<LocalRow>): Local<T> {
        val next = HashMap<String, Known<T>>(l.list.size * 2)
        val rank = HashMap<String, Int>(l.list.size * 2)
        val fresh = ArrayList<Known<T>>()
        var reordered = false
        var lastRank = -1
        for ((i, z) in l.list.withIndex()) {
            val fingerprint = RowFingerprint.of(z)
            val before = known[z.key]
            val k = if (before != null && before.fingerprint == fingerprint) {
                val was = ranks.getValue(z.key)
                if (was < lastRank) reordered = true
                lastRank = was
                before
            } else {
                Known(z.key, fingerprint, lists.decodeOne(domain, z)).also(fresh::add)
            }
            next[z.key] = k
            rank[z.key] = i
        }
        val readable = next.values.count { it.value != null }
        val discarded = l.list.size - readable
        if (discarded > 0) lists.reportUnreadable(domain, discarded, l.list.size)
        val list = if (order == null) {
            l.list.mapNotNull { next.getValue(it.key).value }
        } else {
            arranged = arrange(order, next, rank, fresh, reordered)
            arranged.map { it.value!! }
        }
        known = next
        ranks = rank
        return Local(list, l.state, discarded)
    }

    private fun arrange(
        order: Comparator<in T>,
        next: Map<String, Known<T>>,
        rank: Map<String, Int>,
        fresh: List<Known<T>>,
        reordered: Boolean,
    ): List<Known<T>> {
        val by = Comparator<Known<T>> { a, b -> order.compare(a.value!!, b.value!!) }.thenBy { rank.getValue(it.key) }
        // Many new rows (the first emission, a whole new list) or a store that reordered the unchanged rows (their
        // tie-break moved): one sort is cheaper than inserting row by row, and the only way to the new tie-break.
        if (fresh.size > INSERT_UP_TO || reordered) return next.values.filter { it.value != null }.sortedWith(by)
        val result = ArrayList<Known<T>>(arranged.size + fresh.size)
        for (k in arranged) if (next[k.key] === k) result += k
        for (f in fresh) {
            if (f.value == null) continue
            val at = result.binarySearch(f, by)
            result.add(if (at < 0) -at - 1 else at, f)
        }
        return result
    }

    private companion object {
        /** Above this many changed rows a full sort beats shifting the list once per inserted row. */
        const val INSERT_UP_TO = 64
    }
}
