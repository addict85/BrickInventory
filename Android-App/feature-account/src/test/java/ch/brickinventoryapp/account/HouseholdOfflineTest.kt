package ch.brickinventoryapp.account

import ch.brickinventoryapp.account.ui.viewmodel.HouseholdViewModel
import ch.brickinventoryapp.dataapi.account.HouseholdRepository
import ch.brickinventoryapp.datacollection.account.testing.testHouseholdRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.model.domain.InvitationView
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.state.testing.shown
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The household page without a connection: the stored status reads with its time, changes stay
 * online-only and report the usual error (owner's decision).
 *
 * Counter-checks (run here, :feature-account:testDebugUnitTest):
 *   loadHousehold() without the branch for a transient failure with a stored status → both red
 *     (fetch is Failure, no offlineStatus)
 *   that branch without `offlineStatus = stored.state` → both red (no time)
 *   the success branch keeps offlineStatus → red „back online the time disappears“
 */
@OptIn(ExperimentalCoroutinesApi::class)
class HouseholdOfflineTest {

    private lateinit var paths: PathServer
    private lateinit var t: TestServices
    private var offline = false

    /** The real repository with its store; offline every server call fails as a dead connection does. */
    private fun repository(): HouseholdRepository {
        val real = testHouseholdRepository(t.api)
        return object : HouseholdRepository by real {
            override suspend fun refreshHousehold() = if (offline) Outcome.Failure.Network() else real.refreshHousehold()
            override suspend fun createHouseholdInvite(): Outcome<InvitationView> =
                if (offline) Outcome.Failure.Network() else real.createHouseholdInvite()
        }
    }

    private fun vm() = t.track(HouseholdViewModel(t.session, t.filter(), t.sync, repository(), Clock.System)).shown { it.householdState }

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        paths = PathServer(
            "/api/v2/settings/household" to """{"success":true,"view":[],"is_main":true,"is_sub":false,"currency":"CHF",
                "linked_to":null,"parents":[],"sub_accounts":[{"depth":1,"id":2,"username":"kind","is_self":false}],
                "open_invites":0,"former_links":[]}""",
            "/api/v2/settings/household/invite" to """{"success":true,"code":"K7QF-2M9X","expires_in":86400}""",
        )
        t = TestServices(paths.onTick(), io = Dispatchers.Main)
    }

    @After
    fun tearDown() {
        t.cleanUp()
        Dispatchers.resetMain()
        paths.server.shutdown()
    }

    @Test
    fun `offline the stored household shows with its time, an invitation reports the usual error`() {
        val vm = vm()
        assertNull("fresh from the server", vm.householdState.value.offlineStatus)
        offline = true
        vm.loadHousehold()
        val st = vm.householdState.value
        assertTrue("the stored status counts as loaded: ${st.fetch}", st.fetch is Load.Data)
        assertEquals(listOf("kind"), st.status?.subAccounts?.map { it.username })
        assertNotNull("„Stand von …“ needs the time of the stored status", st.offlineStatus)

        vm.createHouseholdInvite()
        assertTrue("an invitation needs the server", vm.householdState.value.fetch is Load.Failure)
        assertNull(vm.householdState.value.inviteCode)
    }

    @Test
    fun `back online the time disappears`() {
        val vm = vm()
        offline = true
        vm.loadHousehold()
        assertNotNull(vm.householdState.value.offlineStatus)
        offline = false
        vm.loadHousehold()
        assertNull(vm.householdState.value.offlineStatus)
        assertEquals(listOf("kind"), vm.householdState.value.status?.subAccounts?.map { it.username })
    }
}
