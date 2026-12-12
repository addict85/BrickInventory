package ch.brickinventoryapp.data

import androidx.work.WorkRequest
import ch.brickinventoryapp.data.local.OutboxWorker
import ch.brickinventoryapp.data.local.Reconcile
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * The outbox retries an edit with the same Idempotency-Key until [Reconcile.MAX_ATTEMPTS]; the
 * server forgets the key after `keyExpiryHours` (shared/idempotency.json, held to the server's
 * EXPIRY_HOURS by Web-App/test/security/idempotency-db.test.js). A retry after that would act twice.
 *
 * Counter-checks (run here):
 *   MAX_ATTEMPTS 20 → 30 → red “the outbox retries for 108 h …”
 *   keyExpiryHours 72 → 24 in shared/idempotency.json → red “the outbox retries for 58 h …”
 */
class OutboxRetryWindowTest {

    /** WorkManager's exponential backoff: the delay doubles per run and stops at its cap. */
    private fun longestRetrySpanMillis(): Long {
        val first = TimeUnit.SECONDS.toMillis(OutboxWorker.BACKOFF_SECONDS)
        // One gap more than the runs need: an upper bound, also when the first try was the direct one.
        return (0 until Reconcile.MAX_ATTEMPTS).sumOf { n ->
            minOf(first shl minOf(n, 40), WorkRequest.MAX_BACKOFF_MILLIS)
        }
    }

    @Test
    fun `the server keeps a key longer than the outbox retries it`() {
        val text = File("../../shared/idempotency.json").bufferedReader().readText()
        val expiryHours = Json.parseToJsonElement(text).jsonObject.getValue("keyExpiryHours").jsonPrimitive.int
        val span = longestRetrySpanMillis()
        val spanHours = TimeUnit.MILLISECONDS.toHours(span)
        assertTrue(
            "the outbox retries for $spanHours h, the server keeps keys $expiryHours h",
            span < TimeUnit.HOURS.toMillis(expiryHours.toLong())
        )
        assertTrue("the bound counts at least a day of retries ($spanHours h)", spanHours >= 24)
    }
}
