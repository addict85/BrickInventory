package ch.brickinventoryapp.state.testing

import ch.brickinventoryapp.dataapi.session.GuestShares
import ch.brickinventoryapp.dataapi.session.UnsentEdits
import ch.brickinventoryapp.state.session.SessionRepository
import kotlinx.coroutines.Job

/**
 * The SessionService for tests of ViewModels that trigger a sign-out: it only
 * counts along, so a test can check whether and when a sign-out happened.
 */
class SessionFake(private val logoutOn: () -> Unit = {}) : SessionRepository {
    var logouts = 0
        private set

    /** What the last sign-out did with the received shares. */
    var guestShares: GuestShares? = null
        private set
    var unsent: UnsentEdits? = null
        private set

    override fun launch() = Unit
    override fun logout(guestShares: GuestShares, unsent: UnsentEdits): Job {
        logouts++
        this.guestShares = guestShares
        this.unsent = unsent
        logoutOn()
        return Job().apply { complete() }
    }
    override suspend fun signIn(step: suspend () -> Unit) = step()
    override fun secondFactorConfigured() = Unit
    override fun loadSettings() = Unit
    override fun loadMembers() = Unit
    override fun fetchStorageLocations() = Unit
}
