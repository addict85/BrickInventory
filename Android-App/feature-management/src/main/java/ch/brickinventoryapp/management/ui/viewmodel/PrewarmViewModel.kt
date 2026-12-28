package ch.brickinventoryapp.management.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.device.DevicesSettings
import ch.brickinventoryapp.dataapi.device.PreviewStore
import ch.brickinventoryapp.dataapi.device.PrewarmNetwork
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/** The images this device fetches ahead: on which networks, and the space they take. The page only shows and reports wishes. */
@HiltViewModel
public class PrewarmViewModel @Inject constructor(
    private val settings: DevicesSettings,
    private val messages: MessageChannel,
    private val preview: PreviewStore,
) : ViewModel() {

    /** Default until the first read: Wi-Fi only. */
    public val prewarm: StateFlow<Map<PrewarmNetwork, Boolean>> = combine(
        PrewarmNetwork.entries.map { network -> settings.warmUpAllowed(network) },
    ) { values -> PrewarmNetwork.entries.zip(values.toList()).toMap() }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(SUBSCRIPTION_GRACE_MS), WARM_UP_DEFAULT)

    public fun prewarm(network: PrewarmNetwork, allowed: Boolean) {
        viewModelScope.launch { settings.warmUpSet(network, allowed) }
    }

    private val _storeBytes = MutableStateFlow(preview.occupied())

    /** Occupied space of the preview cache; nobody but the user clears it. */
    public val storeBytes: StateFlow<Long> = _storeBytes.asStateFlow()

    /** Fills up again while scrolling; nothing is left offline afterwards. */
    public fun clearStore() {
        preview.clearAll()
        _storeBytes.value = preview.occupied()
        messages.show(Message.Resource(R.string.monitoring_cache_saved))
    }

    public companion object {
        public val WARM_UP_DEFAULT: Map<PrewarmNetwork, Boolean> =
            mapOf(PrewarmNetwork.WIFI to true, PrewarmNetwork.MOBILE to false, PrewarmNetwork.ROAMING to false)

        /** A rotation doesn't end the subscription; only leaving the page lets the store rest. */
        private const val SUBSCRIPTION_GRACE_MS = 5_000L
    }
}
