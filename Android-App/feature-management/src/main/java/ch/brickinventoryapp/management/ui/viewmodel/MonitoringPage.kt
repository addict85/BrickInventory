package ch.brickinventoryapp.management.ui.viewmodel

import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.account.ManagementRepository
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.errorMessage
import ch.brickinventoryapp.state.ui.loadError
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * What the admin page's collaborators share: one state for the page and the ViewModel's scope,
 * so that an action keeps running when the screen goes away but not when the page is closed.
 */
internal class MonitoringPage(
    val admin: ManagementRepository,
    val account: AccountRepository,
    val messages: MessageChannel,
    val state: MutableStateFlow<MonitoringUiState>,
    val scope: CoroutineScope,
) {
    /** A failure names its cause: a switch that silently flips back looks like a bug in the app. */
    fun saved(
        sentence: Int = R.string.monitoring_cache_saved,
        failure: Int = R.string.monitoring_save_failed,
        onSuccess: () -> Unit = {},
        action: suspend () -> Outcome<Unit>,
    ) {
        scope.launch {
            when (val r = action()) {
                is Outcome.Failure -> messages.show(Message.Resource(failure, listOf(errorMessage(r))))
                is Outcome.Success -> {
                    onSuccess()
                    messages.show(Message.Resource(sentence))
                }
            }
        }
    }

    /** A setting into the state; a failure keeps the last values and marks the settings for a retry. */
    fun <T> setting(r: Outcome<T>, take: (MonitoringUiState, T) -> MonitoringUiState) = when (r) {
        is Outcome.Success -> state.update { take(it, r.data) }
        is Outcome.Failure -> state.update { it.copy(settingsFetch = loadError(r)) }
    }
}
