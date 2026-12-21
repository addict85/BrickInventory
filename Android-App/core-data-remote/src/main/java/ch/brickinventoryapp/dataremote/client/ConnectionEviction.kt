package ch.brickinventoryapp.dataremote.client

import okhttp3.ConnectionPool
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

private const val EVICT_WAIT_MS = 1_500L

/**
 * Empties [pools] on a thread of its own: closing a TLS socket writes close_notify, and the callers
 * are taps on the main thread (NetworkOnMainThreadException). The caller still waits, bounded, so
 * the very next request cannot reuse a connection that carried the old trust.
 */
public fun dropConnections(vararg pools: ConnectionPool) {
    val done = CountDownLatch(1)
    thread(name = "drop-connections", isDaemon = true) {
        try {
            pools.forEach { it.evictAll() }
        } finally {
            done.countDown()
        }
    }
    done.await(EVICT_WAIT_MS, TimeUnit.MILLISECONDS)
}
