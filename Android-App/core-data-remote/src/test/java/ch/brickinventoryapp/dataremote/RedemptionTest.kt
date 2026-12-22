package ch.brickinventoryapp.dataremote

import ch.brickinventoryapp.dataapi.account.RedemptionOutcome
import ch.brickinventoryapp.dataremote.redemption.REDEMPTION_MAX_ATTEMPTS
import ch.brickinventoryapp.dataremote.redemption.Redeemer
import ch.brickinventoryapp.dataremote.redemption.RedemptionJob
import ch.brickinventoryapp.dataremote.redemption.RedemptionStep
import ch.brickinventoryapp.dataremote.redemption.redemptionStep
import ch.brickinventoryapp.network.util.NetworkPolicy
import ch.brickinventoryapp.security.VaultFinding
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Signing out without network does not leave the token valid at the server: if
 * the short attempt fails, a job goes into the queue that retries until the
 * server confirms. The worker itself (WorkManager) runs only on the device;
 * checked are canceller and the decision per run; sign-out through the account repository is
 * checked in core-data-collection (LogoutJobTest).
 *
 * Counter-checks:
 *   B  classifyRedemption(): 401 as LATER → red “the canceller …” (401 case)
 *   C  canceller without its own guard (basis unchanged) → red “the canceller
 *      sends exactly this token …” (no Authorization header)
 *   D  redemptionStep(): Gesperrt → GIVEN_UP → red “a locked keystore
 *      waits …”
 *   E in entwerte() the check of the origin removed → red
 *      “a job for a different server sends nothing” (patch redeemer-without-origin)
 *   F  redemptionStep(): Gesperrt gives up after the maximum attempts even with a locked device
 *      (`!deviceLocked &&` removed) → red “with a locked device the job does not give up”
 *      (patch redemption-gives-up-when-locked; CI only)
 */
class RedemptionTest {

    private val server = MockWebServer().apply { start() }
    private val dir = File(System.getProperty("java.io.tmpdir"), "bim-ew-${System.nanoTime()}")

    @After
    fun tearDown() {
        runCatching { server.shutdown() }
        dir.deleteRecursively()
    }

    @Test
    fun `the canceller sends exactly this token to exactly this server`() {
        val redeemer = Redeemer(OkHttpClient.Builder().readTimeout(2, TimeUnit.SECONDS).build(), development = true)
        val basis = server.url("/brick").toString().trimEnd('/')
        server.enqueue(MockResponse().setBody("""{"success":true}"""))
        assertEquals(RedemptionOutcome.REDEEMED, redeemer.redeem(basis, "altes-token"))
        val a = server.takeRequest(1, TimeUnit.SECONDS)!!
        assertEquals("POST", a.method)
        assertEquals("/brick/api/v2/auth/logout", a.path)
        assertEquals("Bearer altes-token", a.getHeader("Authorization"))

        server.enqueue(MockResponse().setResponseCode(401))
        assertEquals(RedemptionOutcome.REDEEMED, redeemer.redeem(basis, "altes-token"))
        server.enqueue(MockResponse().setResponseCode(503))
        assertEquals(RedemptionOutcome.LATER, redeemer.redeem(basis, "altes-token"))
        server.enqueue(MockResponse().setResponseCode(307).setHeader("Location", "/andere-app/fang"))
        assertEquals("It does not follow out of the path", RedemptionOutcome.GIVE_UP, redeemer.redeem(basis, "altes-token"))
        server.takeRequest(1, TimeUnit.SECONDS)
        server.takeRequest(1, TimeUnit.SECONDS)
        server.takeRequest(1, TimeUnit.SECONDS)
        assertNull(server.takeRequest(200, TimeUnit.MILLISECONDS))

        val plaintext = Redeemer(OkHttpClient(), development = false)
        assertEquals("No token in plaintext, not later either", RedemptionOutcome.GIVE_UP, plaintext.redeem(basis, "t"))
        server.shutdown()
        assertEquals(RedemptionOutcome.LATER, redeemer.redeem(basis, "altes-token"))
    }

    @Test
    fun `a job for a different server sends nothing`() {
        val redeemer = Redeemer(OkHttpClient.Builder().readTimeout(2, TimeUnit.SECONDS).build(), development = true)
        val b = server.url("/").toString().trimEnd('/')
        server.enqueue(MockResponse().setResponseCode(503))
        assertEquals(RedemptionOutcome.GIVE_UP, redeemer.redeem(b, "token-von-a", origin = "https://a.example"))
        assertEquals(RedemptionOutcome.GIVE_UP, redeemer.redeem(b, "token-von-a", origin = null))
        assertEquals("A's token went to B", 0, server.requestCount)
        assertEquals(
            "Without a statement the token belongs to the job's server",
            NetworkPolicy.origin(b),
            RedemptionJob(b, "x").origin
        )
    }

    @Test
    fun `a locked keystore waits, a lost key ends the job`() {
        var called = 0
        val redeem = { _: String ->
            called++
            RedemptionOutcome.LATER
        }
        assertEquals(RedemptionStep.AGAIN, redemptionStep(VaultFinding.LockedState, 0, redeem = redeem))
        assertEquals(RedemptionStep.GIVEN_UP, redemptionStep(VaultFinding.Gone, 0, redeem = redeem))
        assertEquals("No call without a token", 0, called)
        assertEquals(RedemptionStep.AGAIN, redemptionStep(VaultFinding.Readable("t"), 0, redeem = redeem))
        assertEquals(
            RedemptionStep.GIVEN_UP,
            redemptionStep(VaultFinding.Readable("t"), REDEMPTION_MAX_ATTEMPTS - 1, redeem = redeem)
        )
        assertEquals(
            RedemptionStep.DONE,
            redemptionStep(VaultFinding.Readable("t"), 3) { RedemptionOutcome.REDEEMED }
        )
        assertTrue(REDEMPTION_MAX_ATTEMPTS >= 10)
    }

    /** The token's key works only unlocked: locked for days is no failure. */
    @Test
    fun `with a locked device the job does not give up`() {
        val last = REDEMPTION_MAX_ATTEMPTS - 1
        val redeem = { _: String -> RedemptionOutcome.LATER }
        assertEquals(
            RedemptionStep.AGAIN,
            redemptionStep(VaultFinding.LockedState, last, deviceLocked = true, redeem = redeem)
        )
        assertEquals(
            RedemptionStep.AGAIN,
            redemptionStep(VaultFinding.LockedState, last * 3, deviceLocked = true, redeem = redeem)
        )
        assertEquals(
            "Unlocked and still locked: a different error that gives up",
            RedemptionStep.GIVEN_UP,
            redemptionStep(VaultFinding.LockedState, last, deviceLocked = false, redeem = redeem)
        )
    }
}
