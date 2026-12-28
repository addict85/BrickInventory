package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.device.AlertPlanner
import ch.brickinventoryapp.dataapi.device.DevicesSettings
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Whether this device shows price alerts as notifications: a setting of the device, not of the account. */
@HiltViewModel
public class AlertMessagesViewModel @Inject constructor(
    private val settings: DevicesSettings,
    private val planner: AlertPlanner,
    private val messages: MessageChannel,
) : ViewModel() {

    public val alertMessagesEnabled: StateFlow<Boolean> =
        settings.alertMessagesEnabled.stateIn(viewModelScope, SharingStarted.WhileSubscribed(SUBSCRIPTION_GRACE_MS), false)

    /**
     * The wish applies immediately, even if scheduling fails; the failure
     * comes with class and message into the snackbar, so „on“ without effect stands out.
     */
    public fun alertMessages(on: Boolean) {
        viewModelScope.launch {
            settings.setAlertMessages(on)
            val error = planner.schedule(on) ?: return@launch
            messages.show(
                Message.Resource(
                    R.string.alert_schedule_failed,
                    listOf("${error::class.java.simpleName}: ${error.message ?: "—"}")
                )
            )
        }
    }

    private companion object {
        /** A rotation doesn't end the subscription; only leaving the page lets the store rest. */
        const val SUBSCRIPTION_GRACE_MS = 5_000L
    }
}
