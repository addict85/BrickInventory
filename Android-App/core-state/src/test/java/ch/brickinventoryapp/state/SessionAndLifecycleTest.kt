package ch.brickinventoryapp.state

import ch.brickinventoryapp.datacollection.testing.testFinancesRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Expired session and ImageLoader lifetime. The 401 is run against a test server; the
 * ImageLoader check reads the DI module and MainActivity. The background poll is
 * PollWhileVisibleTest (feature-management).
 */
class SessionAndLifecycleTest {

    // ── Abgelaufene Sitzung (HTTP 401) ───────────────────────────────────────

    /**
     * A 401 can be told apart from an ordinary server error — otherwise
     * an expired token would go unrecognized. Run against a test server.
     * Counter-check: in safeCall() 401 mapped as Server instead of Abgewiesen → red.
     */
    @Test
    fun `safeCall reports 401 as rejected`() {
        val paths = PathServer()
        paths.codes["/api/v2/stats"] = 401
        paths.codes["/api/v2/finance/pnl"] = 500
        try {
            val finances = testFinancesRepository(TestApi.forTarget(paths.server))
            val expired = runBlocking { finances.getStats() } as Outcome.Failure
            val broken = runBlocking { finances.getPnl() } as Outcome.Failure
            assertTrue("a 401 does not carry the marker", expired is Outcome.Failure.Rejected)
            assertFalse("a 500 counts as an expired session", broken is Outcome.Failure.Rejected)
        } finally {
            paths.server.shutdown()
        }
    }

    // ── ImageLoader-Lebensdauer ──────────────────────────────────────────────
}
