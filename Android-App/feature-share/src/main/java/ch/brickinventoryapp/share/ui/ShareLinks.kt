package ch.brickinventoryapp.share.ui

import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

/** A share link on its way from the arriving intent to its code step. */
public data class PendingShareLink(val host: String, val token: String, val fp: String?, val handoff: Boolean = false)

/**
 * Hands a share link to its code step in memory only. A route is saved with the back stack, which Android may
 * write to disk; so [ShareTarget.Redeem] carries a random id and the token stays here until the step takes it.
 * After the process died the id finds nothing, and the guest opens the link again.
 */
@Singleton
public class ShareLinks @Inject constructor() {
    private val waiting = ConcurrentHashMap<String, PendingShareLink>()

    public fun put(link: PendingShareLink): String = UUID.randomUUID().toString().also { waiting[it] = link }

    /** Once: a second call with the same id gets null. */
    public fun take(id: String): PendingShareLink? = waiting.remove(id)
}
