package ch.brickinventoryapp.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A ViewModel holding one user's data, like the trash list, that never watches Session.logouts itself. */
class UserDataProbe : ViewModel() {
    var owner: String? = null
    var cleared = false
    override fun onCleared() {
        cleared = true
    }
}

/** A screen's filter kept in its SavedStateHandle, as the gallery keeps its search. */
class FilterProbe(val saved: SavedStateHandle) : ViewModel()

/**
 * Sign-out clears every ViewModel of the screens, whether or not it resets itself: account A opens a screen (a
 * destination, like the trash), signs out, account B opens the same screen and sees nothing of A.
 *
 * Counter-checks (each made by hand, the named test turned red):
 *   LockGate without SessionScope → "the next account starts on fresh ViewModels" (the same instance, A's data)
 *   SessionStores.storeFor without store.clear() → "… fresh ViewModels" (A's instance not cleared)
 *   SessionScope without key(generation) → "… fresh ViewModels" (the NavController kept the old store, IllegalStateException)
 *   SessionStores.storeFor returning the old store for a new generation → "a filter kept in the SavedStateHandle …"
 *   (B's gallery finds A's search). The ViewModels no longer reset themselves on Session.logouts: this is the one way.
 */
@RunWith(RobolectricTestRunner::class)
class SessionScopeTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `the next account starts on fresh ViewModels`() {
        var session by mutableLongStateOf(0L)
        val seen = mutableListOf<UserDataProbe>()
        compose.setContent {
            LockGate(locked = false, session = session) { nav ->
                NavHost(nav, startDestination = "trash") {
                    composable("trash") {
                        val probe: UserDataProbe = viewModel()
                        if (seen.lastOrNull() !== probe) seen += probe
                    }
                }
            }
        }
        compose.waitForIdle()
        val first = seen.single()
        first.owner = "A"

        session = 1L
        compose.waitForIdle()

        assertEquals("a second ViewModel for account B", 2, seen.size)
        val second = seen.last()
        assertNotSame(first, second)
        assertTrue("A's ViewModel is cleared on sign-out", first.cleared)
        assertEquals("B sees nothing of A", null, second.owner)
    }

    @Test
    fun `a ViewModel outside the graph goes with the session too, the lock keeps it`() {
        var session by mutableLongStateOf(0L)
        var locked by mutableStateOf(false)
        val seen = mutableListOf<UserDataProbe>()
        compose.setContent {
            LockGate(locked = locked, session = session) {
                val probe: UserDataProbe = viewModel()
                if (seen.lastOrNull() !== probe) seen += probe
            }
        }
        compose.waitForIdle()
        locked = true
        compose.waitForIdle()
        locked = false
        compose.waitForIdle()
        assertEquals("locking and unlocking keeps the session's ViewModel", 1, seen.size)
        assertFalse(seen.single().cleared)

        session = 1L
        compose.waitForIdle()
        assertEquals("a sign-out brings a new one", 2, seen.size)
        assertTrue(seen.first().cleared)
    }

    @Test
    fun `a filter kept in the SavedStateHandle does not reach the next account`() {
        var session by mutableLongStateOf(0L)
        val seen = mutableListOf<FilterProbe>()
        compose.setContent {
            LockGate(locked = false, session = session) { nav ->
                NavHost(nav, startDestination = "gallery") {
                    composable("gallery") {
                        val probe: FilterProbe = viewModel { FilterProbe(createSavedStateHandle()) }
                        if (seen.lastOrNull() !== probe) seen += probe
                    }
                }
            }
        }
        compose.waitForIdle()
        seen.single().saved["search"] = "Technic"

        session = 1L
        compose.waitForIdle()

        assertEquals("a second gallery ViewModel for account B", 2, seen.size)
        assertNull("B's gallery starts with A's search", seen.last().saved.get<String>("search"))
    }
}
