package ch.brickinventoryapp.datashare

import ch.brickinventoryapp.dataapi.share.OwnShareStatus
import ch.brickinventoryapp.dataapi.share.ShareAccess
import ch.brickinventoryapp.dataapi.share.ShareEvent
import ch.brickinventoryapp.dataapi.share.ShareInvitation
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.datashare.testing.testOwnSharesRepository
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * The owner's shares as the repository reads and writes them, against a test server.
 * Counter-checks, each alone red:
 *   A  asOwnShare maps ShareStatus.EXPIRED to ACTIVE → "the list reads every field …"
 *   B  recent without the client check (inApp always false) → "the list reads every field …"
 *   C  invite sends invitation.views in the caller's order → "an invitation lists its views in the server's order"
 *   D  invite without `password = proof.password` → "an invitation lists its views …" (no proof in the body)
 *   E  list() without the filter on REVOKED → "a revoked share of an older server is not listed"
 */
class OwnSharesRepositoryTest {

    private val paths = PathServer()
    private val shares = testOwnSharesRepository(TestApi.forTarget(paths.server))

    @After
    fun tearDown() = paths.server.shutdown()

    private val anna = """{"id":4,"email":"anna@example.org","invitee_name":"Anna","owner_name":"Marco",
        "views":["sets","finances"],"show_purchase_prices":false,"language":"de",
        "created_at":"2026-11-02T09:00:00Z","expires_at":"2027-01-31T09:00:00Z","revoked_at":null,
        "last_opened_at":null,"status":"expired","devices":2,
        "recent":[{"occurred_at":"2026-12-01T07:45:00Z","event":"confirmed","client":"app"},
                  {"occurred_at":"2026-12-02T07:45:00Z","event":"later_kind","client":"web"}]}"""

    @Test
    fun `the list reads every field of a share, its recent accesses included`() {
        paths.responses["/api/v2/shares"] = """{"success":true,"mail_ready":true,"shares":[$anna]}"""
        val r = runBlocking { shares.list() }
        val list = (r as Outcome.Success).data
        assertTrue(list.mailReady)
        val s = list.shares.single()
        assertEquals(setOf(SharedView.SETS, SharedView.FINANCES), s.views)
        assertEquals(OwnShareStatus.EXPIRED, s.status)
        assertEquals(Instant.parse("2027-01-31T09:00:00Z"), s.expiresAt)
        assertEquals(null, s.lastOpenedAt)
        assertEquals(2, s.devices)
        assertEquals(
            listOf(
                ShareAccess(Instant.parse("2026-12-01T07:45:00Z"), ShareEvent.CONFIRMED, inApp = true),
                ShareAccess(Instant.parse("2026-12-02T07:45:00Z"), null, inApp = false),
            ),
            s.recent,
        )
    }

    @Test
    fun `a revoked share of an older server is not listed`() {
        val revoked = anna.replace("\"id\":4", "\"id\":5").replace("\"status\":\"expired\"", "\"status\":\"revoked\"")
        paths.responses["/api/v2/shares"] = """{"success":true,"mail_ready":true,"shares":[$anna,$revoked]}"""
        val r = runBlocking { shares.list() }
        assertEquals(listOf(4), (r as Outcome.Success).data.shares.map { it.id })
    }

    @Test
    fun `an invitation lists its views in the server's order`() {
        paths.responses["/api/v2/shares"] = """{"success":true,"share":$anna}"""
        val invitation = ShareInvitation(
            email = "anna@example.org",
            inviteeName = "Anna",
            ownerName = "Marco",
            views = linkedSetOf(SharedView.FINANCES, SharedView.SETS),
            showPurchasePrices = false,
            validDays = 90,
            language = "de",
        )
        val r = runBlocking { shares.invite(invitation, StepUpProof(password = "Mein-Passwort-1")) }
        assertEquals(4, (r as Outcome.Success).data.id)
        assertTrue(paths.bodyBytes.single(), "\"views\":[\"sets\",\"finances\"]" in paths.bodyBytes.single())
        assertTrue(paths.bodyBytes.single(), "\"password\":\"Mein-Passwort-1\"" in paths.bodyBytes.single())
    }
}
