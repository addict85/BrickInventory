package ch.brickinventoryapp.datacollection.account

import ch.brickinventoryapp.datacollection.account.testing.testHouseholdRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.dataremote.testing.TestStore
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The household reads from the store: a refresh online fills status and members, and without
 * a connection both stay readable with the time of that refresh („Stand von …“).
 *
 * Counter-checks (run here, :core-data:testDebugUnitTest):
 *   refreshHousehold() returns getHousehold() without storing → red „online the household …“
 *     (never loaded) and „offline the stored household …“
 *   HouseholdRows.household(row) drops subAccounts → red „online the household …“ and „offline …“ (sub-account missing)
 *   refreshMembers() adopts an empty list → red „online the household …“ (members missing)
 */
class HouseholdStoreTest {

    private val paths = PathServer(
        "/api/v2/settings/household" to """{"success":true,"view":[],"is_main":true,"is_sub":false,"currency":"CHF",
            "linked_to":null,"parents":[{"id":7,"username":"oma"}],
            "sub_accounts":[{"depth":1,"id":2,"username":"kind","is_self":false}],"open_invites":1,
            "former_links":[{"id":9,"username":"alt","via":null}]}""",
        "/api/v2/sets/household-members" to """{"success":true,"members":[{"depth":0,"id":1,"username":"brickfan","is_self":true},
            {"depth":1,"id":2,"username":"kind","is_self":false}]}""",
    )
    private val repo = testHouseholdRepository(TestApi.forTarget(paths.server), TestStore())

    @After
    fun tearDown() {
        runCatching { paths.server.shutdown() }
    }

    @Test
    fun `online the household and its members fill the store, with their time`() = runBlocking {
        assertNull("never loaded", repo.observeHousehold().first().state)
        assertEquals(Outcome.Success(Unit), repo.refreshHousehold())
        assertEquals(Outcome.Success(Unit), repo.refreshMembers())
        val stored = repo.observeHousehold().first()
        assertNotNull(stored.state)
        val status = stored.single!!
        assertTrue(status.isMain)
        assertEquals(listOf("oma"), status.parentAccounts.map { it.username })
        assertEquals(listOf("kind"), status.subAccounts.map { it.username })
        assertEquals(1, status.openInvites)
        assertEquals(listOf(9), status.formerLinks.map { it.id })
        assertEquals(listOf(MemberView(1, "brickfan", true), MemberView(2, "kind", false)), repo.observeMembers().first().list)
    }

    @Test
    fun `offline the stored household and members read with the time of the last refresh`() = runBlocking {
        repo.refreshHousehold()
        repo.refreshMembers()
        val household = repo.observeHousehold().first()
        val members = repo.observeMembers().first()
        paths.server.shutdown()

        val r = repo.refreshHousehold()
        assertTrue("without a server the refresh fails as transient: $r", r is Outcome.Failure && r.transient)
        assertTrue(repo.refreshMembers() is Outcome.Failure)
        assertEquals(household, repo.observeHousehold().first())
        assertEquals(members, repo.observeMembers().first())
        assertEquals(listOf("kind"), repo.observeHousehold().first().single?.subAccounts?.map { it.username })
    }
}
