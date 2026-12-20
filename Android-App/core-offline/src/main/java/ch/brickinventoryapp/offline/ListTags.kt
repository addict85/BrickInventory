package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.local.StockKind
import kotlinx.coroutines.sync.withLock

/**
 * The server's ETags of the pages a stored list was built from ([OfflineStore.adopt] keeps them). They only hold
 * while the list is the server's plus what still waits; whatever breaks that forgets them.
 */
public class ListTags internal constructor(private val stock: LocalInventory, private val lists: AreaLists) {
    /** The page tags of [domain]'s stored list; null when unknown. */
    public suspend fun of(domain: Domain<*>, area: String): List<String>? = stock.tags(area, domain.kind)

    /** Every page answered 304: the stored list is the server's, only the time of the delivery moves. */
    public suspend fun confirmUnchanged(domain: Domain<*>, area: String) {
        lists.lock(area, domain.kind).withLock { stock.touch(area, domain.kind, lists.clock()) }
    }

    /**
     * The stored list no longer equals the server's plus what waits (an edit left the outbox unaccepted): its
     * tags go, so the next refresh fetches it whole instead of being told „unchanged“.
     */
    public suspend fun forget(kind: StockKind, area: String) {
        lists.lock(area, kind).withLock { stock.rememberTags(area, kind, null) }
    }
}
