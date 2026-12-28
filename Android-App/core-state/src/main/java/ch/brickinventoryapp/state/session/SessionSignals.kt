package ch.brickinventoryapp.state.session

import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.session.ExpiryReason
import ch.brickinventoryapp.dataapi.session.LogoutPath
import ch.brickinventoryapp.dataapi.session.RequestBinding
import ch.brickinventoryapp.dataapi.session.RightsSignal
import ch.brickinventoryapp.dataapi.session.SessionExpiredSignal
import ch.brickinventoryapp.dataapi.session.SessionStore
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import kotlinx.coroutines.flow.filter
import javax.inject.Inject

/**
 * The server's verdicts on the session (401, 403 `only_admins`, a failed deferred
 * sign-out) and the notices about the session as a whole. Kept together so that
 * every such message goes through the one channel the activity shows.
 */
// One parameter per source of a session verdict (expiry, rights, account), all leaving through one channel;
// that one channel is why they are not split.
public class SessionSignals @Inject constructor(
    private val prefs: SessionStore,
    private val sessionExpired: SessionExpiredSignal,
    private val rights: RightsSignal,
    private val messages: MessageChannel,
    private val session: Session,
    private val account: AccountRepository,
    private val addresses: AddressRules,
    private val binding: RequestBinding,
) {

    /** RedemptionWorker's notification can be missing, so the failure is reported here once more. */
    public fun reportFailedRedemption() {
        prefs.failedRedemptions().firstOrNull()?.let { server ->
            messages.show(
                Message.Resource(
                    R.string.logout_failed_text,
                    listOf(addresses.view(server)?.address ?: server)
                )
            )
            prefs.acknowledgeFailedRedemptions()
        }
    }

    /**
     * A 401 on a token that went to an identified server signs out; a failed sign-in
     * attempt does not. The store instead of the session: on a cold start the 401 can
     * arrive before the session's first sync.
     */
    public suspend fun signOutOnExpiry(logout: () -> Unit) {
        sessionExpired.expired.filter { it }.collect {
            sessionExpired.acknowledge()
            if (prefs.tokenNow().isNotBlank()) {
                val text = when (sessionExpired.reason) {
                    ExpiryReason.TOKEN -> R.string.vm_session_expired
                    // Read before the sign-out clears it: where the server refused for good, signing in again changes nothing.
                    ExpiryReason.DEVICE_UNBOUND -> binding.state().refusedText() ?: R.string.vm_session_device_unbound
                }
                messages.show(Message.Resource(text))
                logout()
            }
        }
    }

    /** Said right after the sign-in, not only on the device page: the operator needs time to react. */
    public suspend fun reportRefusedBinding() {
        binding.refusals.collect { cause -> cause.refusedText()?.let { messages.show(Message.Resource(it)) } }
    }

    /** A 403 `only_admins`: catch up on the right; the notification only on the transition. */
    public suspend fun followRights() {
        rights.revoked.filter { it }.collect {
            rights.acknowledge()
            if (session.followUpRights(account)) messages.show(Message.Resource(R.string.vm_rights_revoked))
        }
    }

    public fun loginTooOld(): Unit = messages.show(Message.Resource(R.string.vm_login_too_old))

    public fun loginEndsSoon(): Unit = messages.show(Message.Resource(R.string.vm_login_running_ab))

    /** Only a deferred revocation needs a word; an immediate one is what the user expects. */
    public fun loggedOut(path: LogoutPath?) {
        if (path == LogoutPath.CAUGHT_UP) messages.show(Message.Resource(R.string.vm_logout_caught_up))
    }
}
