package ch.brickinventoryapp.dataremote

import ch.brickinventoryapp.dataremote.token.TokenLimit
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The mirror of the disk in TokenParts: a value that an own write
 * has already overtaken does not turn the memory back. Otherwise the interceptor
 * briefly holds the old token again after discarding.
 *
 * Counter-check:
 *   in TokenLimit.spiegle() the check `raw(now()) == r` removed → red
 *   “an outdated disk value does not turn the memory back” (was: token-zwischen).
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   mirror-lag  the disk mirror takes every value, even an outdated one
 *       → red “an outdated disk value does not turn the memory back”
 */
class MirrorFollowUpTest {

    @Test
    fun `an outdated disk value does not turn the memory back`() = runTest {
        val limit = TokenLimit()
        val stream = Channel<String>(Channel.UNLIMITED)
        var stored = "token-alt"
        var memory: String? = null
        var onRead = 0
        val mirror = launch {
            limit.mirror(
                stream.receiveAsFlow(),
                { stored },
                { it },
                { r: String, report: suspend (String) -> Unit -> report(r) },
                set = { memory = it },
                onRead = { onRead++ }
            )
        }
        stream.send("token-alt")
        testScheduler.runCurrent()
        assertEquals("The first state of the disk arrives", "token-alt", memory)
        assertEquals(1, onRead)

        // Discard: memory first, then the disk; the disk's notification comes too late.
        limit.write {
            memory = ""
            stored = ""
        }
        stream.send("token-zwischen")
        testScheduler.runCurrent()
        assertEquals("an outdated disk value does not turn the memory back", "", memory)

        // A change that did not come via the writes counts.
        stored = "token-fremd"
        stream.send("token-fremd")
        testScheduler.runCurrent()
        assertEquals("token-fremd", memory)
        assertEquals("read counts only the first state", 1, onRead)
        mirror.cancel()
    }
}
