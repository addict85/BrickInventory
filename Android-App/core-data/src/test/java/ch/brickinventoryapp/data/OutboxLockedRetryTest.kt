package ch.brickinventoryapp.data

import androidx.work.ListenableWorker.Result
import ch.brickinventoryapp.data.local.ReconcileOutcome
import ch.brickinventoryapp.data.local.outboxResult
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.IOException

/**
 * A send run that finds the stock database closed on a locked device tries again later; unlocked, the same
 * error stays an error.
 *
 * Counter-check (seen red): outboxResult without its catch → red “locked, a closed store is a retry”.
 */
class OutboxLockedRetryTest {

    private fun run(locked: Boolean, send: suspend () -> ReconcileOutcome) = runBlocking { outboxResult({ locked }, send) }

    @Test
    fun `locked, a closed store is a retry`() {
        assertEquals("locked, a closed store is a retry", Result.retry(), run(locked = true) { throw IOException("store key locked") })
    }

    @Test(expected = IOException::class)
    fun `unlocked, the error stays an error`() {
        run(locked = false) { throw IOException("disk") }
    }

    @Test
    fun `a finished run succeeds`() {
        assertEquals(Result.success(), run(locked = false) { ReconcileOutcome.entries.first { !it.again(false) } })
    }
}
