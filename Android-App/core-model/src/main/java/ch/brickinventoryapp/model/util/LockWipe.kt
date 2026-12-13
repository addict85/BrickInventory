package ch.brickinventoryapp.model.util

import java.util.concurrent.CopyOnWriteArrayList
import javax.inject.Inject
import javax.inject.Singleton

/**
 * What holds key material, a token or private content in memory registers here. When the device locks (screen off
 * with a secure lock screen) every holder drops its references, so nothing reaches them before unlocking; Strings
 * stay in the heap until the collector reuses it, only byte arrays can be zeroed. [restore] runs after unlocking
 * for holders that cannot reload lazily (the token mirror of the interceptor).
 */
@Singleton
public class LockWipe @Inject constructor() {
    private class Holder(val wipe: () -> Unit, val restore: () -> Unit)

    private val holders = CopyOnWriteArrayList<Holder>()

    public fun register(wipe: () -> Unit, restore: () -> Unit = {}) {
        holders += Holder(wipe, restore)
    }

    // One failing holder must not keep the others' secrets in memory; the failure itself only
    // means that holder reloads lazily, so there is nothing to report.
    public fun wipe(): Unit = holders.forEach { h -> catchUnlessCancelled { h.wipe() } }

    public fun restore(): Unit = holders.forEach { h -> catchUnlessCancelled { h.restore() } }
}
