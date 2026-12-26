package ch.brickinventoryapp.state

import ch.brickinventoryapp.data.message.MessageQueue
import ch.brickinventoryapp.dataapi.session.GuestShares
import ch.brickinventoryapp.dataapi.session.SessionCleanup
import ch.brickinventoryapp.dataapi.session.UnsentEdits
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.account.testing.testHouseholdRepository
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.dataremote.redemption.LogoutState
import ch.brickinventoryapp.dataremote.testing.FakeApi
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.OutboxStateFake
import ch.brickinventoryapp.state.testing.StorageStore
import ch.brickinventoryapp.state.testing.testSession
import ch.brickinventoryapp.state.ui.Logout
import ch.brickinventoryapp.state.ui.LogoutHook
import ch.brickinventoryapp.state.ui.ScopeService
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/**
 * Signing out in order: device cleanup first, then widget, session and scope — and a
 * broken widget hook must not leave the session signed in. What the cleanup removes on
 * the device is LogoutCleansEverythingTest in core-data.
 *
 * Counter-check: `catchUnlessCancelled` around `logoutHook.loggedOut()` removed in Logout.kt
 * → red "a failing widget hook does not keep the session signed in" (IllegalStateException).
 * Counter-check (not measured): Logout.execute() passing GuestShares.KEEP to the cleanup whatever it got
 * → red "the device is cleaned before …" (cleanup:KEEP instead of cleanup:REMOVE).
 * Counter-checks as patches:
 *   A  Logout.settle() giving up whatever it got → red "unsent edits stay …" (givenUp 1).
 */
class LogoutOrderTest {

    private val fake = FakeApi()
    private val steps = mutableListOf<String>()
    private val edits = OutboxStateFake()
    private val messages = MessageQueue()
    private val session = testSession().apply { loggedIn(admin = false) }
    private val scope = ScopeService(StorageStore(), testHouseholdRepository(fake.api), testPartsRepository(fake.api))

    private fun logout(hook: LogoutHook) = Logout(
        SessionCleanup { guestShares -> steps += "cleanup:$guestShares" },
        hook,
        session,
        scope,
        LogoutState(testAccountRepository(fake.api), { null }) { },
        edits,
        messages,
    )

    @Test
    fun `the device is cleaned before widget and session forget the account`() = runTest {
        scope.setAccount(ScopeFilter.View.GALLERY, "7")
        logout { steps += "widget" }.execute(GuestShares.REMOVE, UnsentEdits.KEEP)

        assertEquals("the choice about received shares reaches the cleanup", listOf("cleanup:REMOVE", "widget"), steps)
        assertFalse(session.state.value.isLoggedIn)
        assertEquals(1L, session.logouts.value)
        assertEquals(ScopeFilter.ALL, scope.accounts.value.scopeModes[ScopeFilter.View.GALLERY] ?: ScopeFilter.ALL)
    }

    @Test
    fun `a failing widget hook does not keep the session signed in`() = runTest {
        logout { error("widget gone") }.execute(GuestShares.KEEP, UnsentEdits.KEEP)

        assertEquals(listOf("cleanup:KEEP"), steps)
        assertFalse(session.state.value.isLoggedIn)
    }

    @Test
    fun `unsent edits stay and are named, unless the person gave them up`() = runTest {
        edits.number.value = 2
        logout { }.execute(GuestShares.KEEP, UnsentEdits.KEEP)
        assertEquals(0, edits.givenUp)
        assertEquals(Message.Quantity(R.plurals.logout_unsent_kept, 2), messages.message.value)

        messages.acknowledge()
        logout { }.execute(GuestShares.KEEP, UnsentEdits.DROP)
        assertEquals(1, edits.givenUp)
        assertEquals(null, messages.message.value)
    }
}
