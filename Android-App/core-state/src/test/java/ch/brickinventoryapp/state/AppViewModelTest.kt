package ch.brickinventoryapp.state

import ch.brickinventoryapp.data.message.MessageQueue
import ch.brickinventoryapp.data.session.PasswordRequiredState
import ch.brickinventoryapp.data.session.SecondFactorState
import ch.brickinventoryapp.dataapi.session.GuestShares
import ch.brickinventoryapp.dataapi.session.UnsentEdits
import ch.brickinventoryapp.dataapi.stock.OutboxState
import ch.brickinventoryapp.dataremote.testing.FakeApi
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.session.SessionRepository
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.state.ui.AppLink
import ch.brickinventoryapp.state.ui.MandatorySteps
import ch.brickinventoryapp.state.ui.OutboxNotifier
import ch.brickinventoryapp.state.ui.ScaffoldNotices
import ch.brickinventoryapp.state.ui.viewmodel.AppViewModel
import ch.brickinventoryapp.uistate.ScrollMemory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

/**
 * The AppViewModel put to the test: it passes session, mandatory screens and notifications on to the
 * activity and decides two things itself — what gets reloaded in the foreground
 * and which set a tapped notification may open.
 *
 * Counter-checks (one patch each, measured red):
 *   A  app-foreground-without-session   inForeground() without `if (!state.value.isLoggedIn) return`
 *                                  → red “signed out the foreground reloads nothing …”
 *   app-message-target-unchecked    requestLink() without the set-number check
 *                                  → red „a start from outside opens only a valid target …“
 *   app-message-not-acknowledged    clearSnackbar() doesn't call acknowledge() → red “the snackbar shows the channel …”
 *   key-binding-on-every-start      keyBindings derived from `state.isLoggedIn` (the former
 *                                  MainActivity trigger) → red „only a fresh sign-in binds …“
 *   key-binding-twice               keyBindings without take() → red „only a fresh sign-in binds …“
 */
class AppViewModelTest {

    private val t = TestServices(FakeApi().api)

    /** Counts what the AppViewModel triggers on the session. */
    private class SessionSteps : SessionRepository {
        val called = mutableListOf<String>()
        override fun launch() { called += "starte" }
        override fun logout(guestShares: GuestShares, unsent: UnsentEdits): Job {
            called += "abmelden:$guestShares"
            return Job().apply { complete() }
        }
        override suspend fun signIn(step: suspend () -> Unit) = step()
        override fun secondFactorConfigured() { called += "faktor" }
        override fun loadSettings() { called += "einstellungen" }
        override fun loadMembers() { called += "mitglieder" }
        override fun fetchStorageLocations() { called += "lagerorte" }
    }

    private val steps = SessionSteps()
    private val session: Session = t.session
    private val channel = MessageQueue()
    private val password = PasswordRequiredState()
    private val factor = SecondFactorState()
    private val outbox = object : OutboxNotifier {
        override val pending: StateFlow<Int> = MutableStateFlow(3)
        override fun launch(scope: CoroutineScope) = Unit
        override val waiting: Flow<List<OutboxState.WaitingChange>> = flowOf(emptyList())
        override suspend fun sendNow() = true
        override suspend fun discard(id: Long) = false
        override val held: Flow<List<OutboxState.HeldChange>> = flowOf(emptyList())
        override suspend fun resend(id: Long) = false
        override suspend fun dropHeld(id: Long) = false
    }
    private val vm = AppViewModel(
        steps,
        session,
        t.viewport,
        ScrollMemory(),
        ScaffoldNotices(channel, outbox),
        MandatorySteps(password, factor, steps)
    )

    @After fun tearDown() { t.cleanUp() }

    @Test
    fun `signed out the foreground reloads nothing, signed in settings and filter lists`() {
        vm.inForeground()
        assertEquals(emptyList<String>(), steps.called)
        session.loggedIn(admin = false)
        vm.inForeground()
        assertEquals(listOf("einstellungen", "mitglieder", "lagerorte"), steps.called)
    }

    /** What one activity's collector receives in [during]; the next collector is a recreated activity. */
    private fun bindingsSeen(during: () -> Unit = {}): Int = runBlocking {
        var seen = 0
        val activity = launch(Dispatchers.Unconfined) { vm.keyBindings.collect { seen++ } }
        during()
        activity.cancel()
        seen
    }

    @Test
    fun `only a fresh sign-in binds the device key, once`() {
        // The stored token at app start: signed in, but not freshly.
        session.loginChanged("https://nas.example", loggedIn = true)
        assertEquals("app start with a stored token", 0, bindingsSeen())
        assertEquals("recreated activity", 0, bindingsSeen())
        assertEquals("fresh sign-in", 1, bindingsSeen { session.loggedIn(admin = false) })
        assertEquals("recreated after the sign-in", 0, bindingsSeen())
        session.loggedIn(admin = false)
        assertEquals("a sign-in while no activity collects waits for the next one", 1, bindingsSeen())
        session.loggedIn(admin = false)
        session.loggedOut()
        assertEquals("signed out in between", 0, bindingsSeen())
    }

    @Test
    fun `a start from outside opens only a valid target until it is handled`() {
        vm.requestLink(AppLink.SetDetail("75192-1"))
        assertEquals(AppLink.SetDetail("75192-1"), vm.linkTarget.value)
        vm.linkHandled()
        assertNull(vm.linkTarget.value)
        // The number becomes part of a route: whatever is not a set number opens nothing.
        vm.requestLink(AppLink.SetDetail("../../konto"))
        assertNull(vm.linkTarget.value)
        vm.requestLink(null)
        assertNull(vm.linkTarget.value)
        vm.requestLink(AppLink.Wanted)
        assertEquals(AppLink.Wanted, vm.linkTarget.value)
    }

    @Test
    fun `the snackbar shows the channel, acknowledged the next one moves up`() {
        channel.show(Message.Resource(1))
        channel.show(Message.Resource(2))
        assertEquals(Message.Resource(1), vm.snackbar.value)
        vm.clearSnackbar()
        assertEquals(Message.Resource(2), vm.snackbar.value)
    }

    @Test
    fun `sign-out, second factor and obligations go through to session and store`() {
        vm.logout()
        vm.secondFactorConfigured()
        vm.logout(GuestShares.REMOVE)
        assertEquals("the received shares stay unless asked", listOf("abmelden:KEEP", "faktor", "abmelden:REMOVE"), steps.called)
        password.report()
        factor.report()
        assertEquals(true, vm.startPasswordNeeded.value)
        assertEquals(true, vm.secondFactorNeeded.value)
        assertEquals(3, vm.pendingChanges.value)
        assertSame("the same session as the areas", session.state, vm.state)
    }
}
