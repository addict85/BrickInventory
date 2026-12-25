package ch.brickinventoryapp.datacollection.account

import ch.brickinventoryapp.datacollection.account.testing.testHouseholdRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.InvitationView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PurchaseChange
import ch.brickinventoryapp.model.domain.PurchaseCorrection
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

/**
 * Household and purchases (HouseholdRepositoryImpl) against a test server: invitations, linking and the purchases
 * of sets, parts and figures reach their addresses; a set's purchase sends `purchase_price`, a piece's `unit_price`;
 * the set totals the server returns after a change reach the result. HouseholdStoreTest checks the household's
 * place in the store; this test checks what crosses the wire.
 *
 * Counter-checks (by hand, not run in this change):
 *   A  updatePartAcquisition with changeForSet instead of changeForPiece → red „a set's purchase carries the purchase
 *      price, a piece's the unit price“;
 *   B  unlinkHousehold always sending both ids → red „unlinking names only the side it knows“;
 *   C  withSummary ignoring an empty set number → red „the totals after a change reach the result“ (summary true);
 *   D  redeemHouseholdInvite without the factor code → red „an invitation is checked, then redeemed with proof“.
 *
 * Counter-checks:
 *   E  deleteFigAcquisition without the success check (mapData) → red „each purchase call answers what the server said“;
 *   F  asPurchases() dropping the totals' quantity → red there (0 instead of 4).
 */
class PurchaseAddressesTest {

    private val bodies = mutableMapOf<String, String>()
    private val paths = PathServer().apply {
        priority = { _, path -> 200 to (bodies[path.substringBefore('?')] ?: """{"success":true}""") }
    }
    private val household = testHouseholdRepository(paths.onTick())

    @After
    fun tearDown() {
        paths.checkReadIn()
        paths.server.shutdown()
    }

    @Test
    fun `an invitation is checked, then redeemed with proof`() = runBlocking {
        bodies["/api/v2/settings/household/invite"] = """{"success":true,"code":"K7Q2","expires_in":600}"""
        bodies["/api/v2/settings/household/redeem/check"] = """{"success":true,"inviter":{"username":"eltern"}}"""
        assertEquals(Outcome.Success(InvitationView("K7Q2", 600)), household.createHouseholdInvite())
        assertEquals(Outcome.Success("eltern"), household.checkHouseholdInvite("K7Q2"))
        assertTrue(household.redeemHouseholdInvite("K7Q2", StepUpProof(password = "secret", code = "123456")) is Outcome.Success)
        val redeem = paths.bodyBytes.last()
        assertTrue(redeem, "\"code\":\"K7Q2\"" in redeem && "\"password\":\"secret\"" in redeem && "\"factor_code\":\"123456\"" in redeem)
    }

    @Test
    fun `unlinking names only the side it knows`() = runBlocking {
        household.unlinkHousehold(subUserId = 5, mainUserId = null)
        household.unlinkHousehold(subUserId = null, mainUserId = 2)
        household.discardSeparateAccount(5)
        assertEquals(
            listOf(
                "POST /api/v2/settings/household/unlink",
                "POST /api/v2/settings/household/unlink",
                "POST /api/v2/settings/household/former/dismiss"
            ),
            paths.requests.toList(),
        )
        assertEquals(listOf("""{"sub_user_id":5}""", """{"main_user_id":2}""", """{"sub_user_id":5}"""), paths.bodyBytes.toList())
    }

    @Test
    fun `a set's purchase carries the purchase price, a piece's the unit price`() = runBlocking {
        val correction = PurchaseCorrection(Money(12_5000), Condition.USED, 2, LocalDate.of(2026, 3, 1), 7)
        household.updateAcquisition("75192-1", 3, Money(12_5000), Condition.USED, 2, "2026-03-01", 7)
        household.updatePartAcquisition("3001", 5, 4, correction)
        household.updateFigAcquisition("sw0001", 6, correction)
        household.deleteAcquisition("75192-1", 3)
        household.deletePartAcquisition("3001", 5, 4)
        household.deleteFigAcquisition("sw0001", 6)
        household.getAcquisitions("75192-1")
        household.getPartAcquisitions("3001", 5)
        household.getFigAcquisitions("sw0001")
        assertEquals(
            listOf(
                "PUT /api/v2/sets/75192-1/acquisitions/3", "PUT /api/v2/parts/3001/5/acquisitions/4", "PUT /api/v2/minifigs/sw0001/acquisitions/6",
                "DELETE /api/v2/sets/75192-1/acquisitions/3", "DELETE /api/v2/parts/3001/5/acquisitions/4",
                "DELETE /api/v2/minifigs/sw0001/acquisitions/6", "GET /api/v2/sets/75192-1/acquisitions",
                "GET /api/v2/parts/3001/5/acquisitions", "GET /api/v2/minifigs/sw0001/acquisitions",
            ),
            paths.requests.toList(),
        )
        val (set, part, figure) = paths.bodyBytes.take(3)
        assertTrue(set, "\"purchase_price\":12.5" in set && "\"date\":\"2026-03-01\"" in set && "\"owner_user_id\":7" in set)
        assertTrue(part, "\"unit_price\":12.5" in part && "\"date\":\"2026-03-01\"" in part)
        assertTrue(figure, "\"unit_price\":12.5" in figure && "\"quantity\":2" in figure)
    }

    @Test
    fun `the totals after a change reach the result`() = runBlocking {
        bodies["/api/v2/sets/75192-1/acquisitions/3"] =
            """{"success":true,"set":{"set_number":"75192-1","condition":"N","acq_count":1,"used_count":0,"conditions":["N"]},"parts":2,"minifigs":1}"""
        assertEquals(Outcome.Success(PurchaseChange(summary = true, parts = 2, figures = 1)), household.deleteAcquisition("75192-1", 3))
        bodies["/api/v2/sets/75192-1/acquisitions/3"] = """{"success":true,"set":{"set_number":""}}"""
        assertEquals(Outcome.Success(PurchaseChange(summary = false)), household.deleteAcquisition("75192-1", 3))
        bodies["/api/v2/sets/75192-1/acquisitions/3"] = """{"success":false}"""
        assertEquals(Outcome.Failure.Refusal(), household.deleteAcquisition("75192-1", 3))
    }

    @Test
    fun `each purchase call answers what the server said`() = runBlocking {
        val list = """{"success":true,"acquisitions":[],"totals":{"quantity":4,"average_price":null,"priced_rows":0}}"""
        listOf("/api/v2/sets/75192-1/acquisitions", "/api/v2/parts/3001/5/acquisitions", "/api/v2/minifigs/sw0001/acquisitions")
            .forEach { bodies[it] = list }
        val reads = listOf(
            household.getAcquisitions("75192-1"),
            household.getPartAcquisitions("3001", 5),
            household.getFigAcquisitions("sw0001"),
        )
        assertEquals(listOf(4, 4, 4), reads.map { (it as Outcome.Success).data.sums.quantity })

        val correction = PurchaseCorrection(Money(12_5000), Condition.USED, 2, LocalDate.of(2026, 3, 1), 7)
        assertEquals(
            List(3) { Outcome.Success(PurchaseChange()) },
            listOf(
                household.updateAcquisition("75192-1", 3, null, Condition.NEW, null, null, null),
                household.updatePartAcquisition("3001", 5, 4, correction),
                household.updateFigAcquisition("sw0001", 6, correction),
            ),
        )
        assertEquals(
            List(4) { Outcome.Success(Unit) },
            listOf(
                household.deletePartAcquisition("3001", 5, 4),
                household.deleteFigAcquisition("sw0001", 6),
                household.unlinkHousehold(subUserId = 5, mainUserId = null),
                household.discardSeparateAccount(5),
            ),
        )

        listOf(
            "/api/v2/parts/3001/5/acquisitions/4",
            "/api/v2/minifigs/sw0001/acquisitions/6",
            "/api/v2/settings/household/unlink",
            "/api/v2/settings/household/former/dismiss",
        ).forEach { bodies[it] = """{"success":false}""" }
        assertEquals(
            List(4) { Outcome.Failure.Refusal() },
            listOf(
                household.deletePartAcquisition("3001", 5, 4),
                household.deleteFigAcquisition("sw0001", 6),
                household.unlinkHousehold(subUserId = 5, mainUserId = null),
                household.discardSeparateAccount(5),
            ),
        )
    }
}
