package ch.brickinventoryapp.state.ui

import java.util.concurrent.atomic.AtomicReference
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The target of a start from outside, stored in-process. The exported MainActivity reads no extras or data:
 * only the entry activities (MessageEntryPoint, LinkEntryPoint) check the target and put it here.
 */
@Singleton
public class LinkInbox @Inject constructor() {
    private val target = AtomicReference<AppLink?>(null)

    /** @return false if there is no target; an earlier valid one then stays. */
    public fun put(link: AppLink?): Boolean {
        target.set(link ?: return false)
        return true
    }

    /** Fetch once: a second start of the same activity doesn't open the target again. */
    public fun pickUp(): AppLink? = target.getAndSet(null)
}
