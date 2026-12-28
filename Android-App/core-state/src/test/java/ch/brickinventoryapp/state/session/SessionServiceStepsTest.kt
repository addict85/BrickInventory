package ch.brickinventoryapp.state.session

import ch.brickinventoryapp.data.message.MessageQueue
import ch.brickinventoryapp.data.session.ExpiredState
import ch.brickinventoryapp.data.session.RightsState
import ch.brickinventoryapp.data.session.SecondFactorState
import ch.brickinventoryapp.dataapi.session.BindingState
import ch.brickinventoryapp.dataapi.session.ExpiryReason
import ch.brickinventoryapp.dataapi.session.LogoutPath
import ch.brickinventoryapp.dataapi.session.RequestBinding
import ch.brickinventoryapp.dataapi.session.SessionStore
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.account.testing.testManagementRepository
import ch.brickinventoryapp.dataremote.testing.FakeApi
import ch.brickinventoryapp.dataremote.testing.StorageSessionStore
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.testSession
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * SessionService's own steps, with fakes for the scope above it: a sign-in loads
 * filter, accounts, locations and stock once and warms the images; a second account loads anew, the
 * same one again does not; signing out runs the sign-out once, says when the server caught up later,
 * and asks for the default design; a refused request proof signs out with its own sentence. 401, expiry, rights and server start: SessionServiceTest.
 *
 * Counter-checks (seen red):
 *   followLogin() without distinctUntilChanged → red “the same sign-in again loads nothing anew”
 *   A  login() without followUp.warm() → red “a sign-in loads … and warms the images”
 *   logout() without the design request → red “signing out runs the sign-out once …”
 *   SessionSignals showing vm_session_expired for every reason → red "a refused request proof signs out with its
 *     own sentence"
 *   B  reportRefusedBinding() not launched, or binding.state() not read at the expiry → red "a device refused for
 *      good hears …"
 */
@OptIn(ExperimentalCoroutinesApi::class)
class SessionServiceStepsTest {

    private val tick = StandardTestDispatcher()
    private val fake = FakeApi()
    private val store = StorageSessionStore()

    /** An unrelated write to the store: DataStore then emits every key again, unchanged ones too. */
    private val writes = MutableStateFlow(0)
    private val prefs = object : SessionStore by store {
        override val serverUrl: Flow<String> = combine(store.server, writes) { url, _ -> url }
        override val authToken: Flow<String> = combine(store.token, writes) { token, _ -> token }
    }
    private val session = testSession()
    private val messages = MessageQueue()
    private val steps = mutableListOf<String>()
    private var path: LogoutPath? = null
    private val expired = ExpiredState()
    private val binding = object : RequestBinding {
        var state = BindingState.NONE
        override val refusals = MutableSharedFlow<BindingState>()
        override fun afterSignIn() = Unit
        override fun state() = state
    }

    private val filters = object : FilterSource {
        override suspend fun loadFilter() { steps += "filter" }
        override suspend fun loadMembers() { steps += "members" }
        override suspend fun fetchStorageLocations() { steps += "locations" }
        override suspend fun loadOwnLocations() { steps += "own" }
    }

    private val stock = object : StockReconciliation {
        override suspend fun sets(): Outcome<Unit> {
            steps += "sets"
            return Outcome.Success(Unit)
        }
        override suspend fun wantedList(): Outcome<Unit> = Outcome.Success(Unit)
        override suspend fun parts(): Outcome<Unit> = Outcome.Success(Unit)
        override suspend fun figures(): Outcome<Unit> = Outcome.Success(Unit)
        override suspend fun stock() = Unit
        override fun partsChanged(): Flow<Unit> = emptyFlow()
        override fun minifigsChanged(): Flow<Unit> = emptyFlow()
        override fun inventoryChanged(): Flow<Unit> = emptyFlow()
    }

    private fun withService(block: suspend TestScope.(SessionService) -> Unit) = runTest(tick) {
        val scope = CoroutineScope(SupervisorJob() + tick)
        val account = testAccountRepository(fake.api)
        val service = SessionService(
            prefs = prefs,
            signals = SessionSignals(prefs, expired, RightsState(), messages, session, account, NetworkAddressRules, binding),
            accountSync = AccountSync(account, testManagementRepository(fake.api), prefs, session, SecondFactorState()),
            followUp = LoginFollowUp(filters, stock) { steps += "warm" },
            logoutProcess = LogoutProcess { _, _ ->
                steps += "logout"
                store.token.value = ""
                path
            },
            addresses = NetworkAddressRules,
            scope = scope,
            clock = Clock.System,
        )
        try {
            service.launch()
            block(service)
        } finally {
            scope.cancel()
        }
    }

    private fun signIn(server: String, token: String) {
        store.server.value = server
        store.token.value = token
    }

    @Test
    fun `a sign-in loads filter, accounts, locations and stock once and warms the images`() = withService {
        signIn("https://brick.example", "token")
        advanceUntilIdle()
        assertEquals(listOf("filter", "locations", "members", "own", "sets", "warm"), steps.sorted())
        assertTrue("the session knows the sign-in", session.state.value.isLoggedIn)
        assertEquals("https://brick.example", session.state.value.serverUrl)
    }

    @Test
    fun `a second account loads anew, the same sign-in again loads nothing anew`() = withService {
        signIn("https://brick.example", "token")
        advanceUntilIdle()
        writes.value++
        advanceUntilIdle()
        assertEquals("the same sign-in again loads nothing anew", 1, steps.count { it == "filter" })

        signIn("https://other.example", "token-2")
        advanceUntilIdle()
        assertEquals("the new account loads its own filter", 2, steps.count { it == "filter" })
        assertEquals("https://other.example", session.state.value.serverUrl)
    }

    @Test
    fun `signing out runs the sign-out once, then asks for the default design`() = withService { service ->
        signIn("https://brick.example", "token")
        advanceUntilIdle()
        val designs = fake.callsOf("getAppTheme")
        path = LogoutPath.CAUGHT_UP
        service.logout().join()
        advanceUntilIdle()
        assertEquals("signing out runs the sign-out once", 1, steps.count { it == "logout" })
        assertTrue("signed out, the server's default design is asked", fake.callsOf("getAppTheme") > designs)
        assertEquals(
            "a revocation the server caught up later is said",
            Message.Resource(R.string.vm_logout_caught_up),
            messages.message.value
        )
        assertFalse("without a token no step of the account runs again", steps.count { it == "filter" } > 1)
    }

    @Test
    fun `a refused request proof signs out with its own sentence`() = withService {
        signIn("https://brick.example", "token")
        advanceUntilIdle()
        expired.notifyExpired(ExpiryReason.DEVICE_UNBOUND)
        advanceUntilIdle()
        assertEquals("signed out", 1, steps.count { it == "logout" })
        assertEquals(Message.Resource(R.string.vm_session_device_unbound), messages.message.value)
    }

    @Test
    fun `a device refused for good hears what the operator can do, at sign-in and when signed out`() = withService {
        signIn("https://brick.example", "token")
        advanceUntilIdle()
        binding.refusals.emit(BindingState.REFUSED_APP)
        advanceUntilIdle()
        assertEquals("right after the sign-in", Message.Resource(R.string.binding_refused_app), messages.message.value)
        messages.acknowledge()

        binding.state = BindingState.REFUSED_DEVICE
        expired.notifyExpired(ExpiryReason.DEVICE_UNBOUND)
        advanceUntilIdle()
        assertEquals("not \"sign in again\"", Message.Resource(R.string.binding_refused_device), messages.message.value)
    }
}
