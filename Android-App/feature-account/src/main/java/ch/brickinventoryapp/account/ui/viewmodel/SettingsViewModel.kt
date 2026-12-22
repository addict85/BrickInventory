package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.account.ui.AlarmOverviewUiState
import ch.brickinventoryapp.dataapi.account.AccountSettingsRepository
import ch.brickinventoryapp.dataapi.collection.AlarmRepository
import ch.brickinventoryapp.dataapi.parts.StorageLocationsRepository
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.AlarmDirection
import ch.brickinventoryapp.model.domain.AlarmInput
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.LocationEntryView
import ch.brickinventoryapp.model.domain.LocationView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PriceAlertView
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.session.loadSettings
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.state.ui.viewmodel.AreaContext
import ch.brickinventoryapp.state.ui.viewmodel.DeletionMark
import ch.brickinventoryapp.state.ui.viewmodel.FilterChoice
import ch.brickinventoryapp.state.ui.viewmodel.Messages
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.state.ui.viewmodel.servers
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Settings that live on the server: currency, condition, price alerts, storage locations. What belongs to the
 * device (language, dark design, notifications) is in AppViewModel.
 */
@HiltViewModel
public class SettingsViewModel @Inject constructor(
    area: AreaContext,
    private val sync: StockReconciliation,
    private val account: AccountSettingsRepository,
    private val alerts: AlarmRepository,
    private val parts: StorageLocationsRepository,
) : ViewModel(), FilterChoice by area.filter, SettingsActions {
    private val session: Session = area.session
    private val filter: FilterChoice = area.filter
    private val messages: Messages = area.messages

    /** On opening settings, once per server address, not as a standing subscription: the state barely changes outside it. */
    public val state: StateFlow<AppUiState> = session.state.refreshingOn(session.servers()) { session.loadSettings(account) }
        .stateIn(viewModelScope, WHILE_SHOWN, session.state.value)

    /** A storage location that's only deleted once the snackbar ends without "Undo". */
    public val locationRoute: DeletionMark<LocationEntryView> = DeletionMark<LocationEntryView>(viewModelScope) { deleteLocation(it.id) }

    /** The storage-locations page reads it; whoever opens it gets their own locations fresh. */
    private fun withoutGone(st: StorageUiState, gone: LocationEntryView?): StorageUiState =
        if (gone == null) st else st.copy(own = st.own.filterNot { it.id == gone.id })

    /** Own scope only, as on the web: the page manages one's own locations, not the household's. */
    private val occupancy = MutableStateFlow<Map<String, LocationView>?>(null)

    private suspend fun loadOccupancy() {
        val r = parts.getLocations(AccountSelection.Own)
        if (r is Outcome.Success) occupancy.value = r.data.associateBy { it.location }
    }

    override val storageState: StateFlow<StorageUiState> =
        combine(filter.storageState, locationRoute.value, occupancy) { st, gone, occ -> withoutGone(st, gone).copy(occupancy = occ) }
            .refreshingOn(flowOf(Unit)) {
                loadOwnLocations()
                viewModelScope.launch { loadOccupancy() }
            }
            .stateIn(viewModelScope, WHILE_SHOWN, withoutGone(filter.storageState.value, locationRoute.value.value))

    /** A price alert that's only deleted once the snackbar ends without "Undo"; finding a threshold again is work. */
    public val alarmDelete: DeletionMark<PriceAlertView> = DeletionMark(viewModelScope) { deleteAlarm(it.setNumber, it.condition) }

    private val _alarmOverview = MutableStateFlow(AlarmOverviewUiState())
    public val alarmOverview: StateFlow<AlarmOverviewUiState> =
        combine(_alarmOverview, alarmDelete.value) { overview, gone -> withoutAlarm(overview, gone) }
            .refreshingOn(flowOf(Unit)) { loadAlarmOverview() }
            .stateIn(viewModelScope, WHILE_SHOWN, _alarmOverview.value)

    // ── Currency and condition ──────────────────────────────────────────────────

    /** A different currency or condition changes every price: the cache fetches them anew. */
    override fun saveSettings(currency: CurrencyCode, condition: Condition) {
        viewModelScope.launch {
            when (val r = account.updateSettings(currency, condition)) {
                is Outcome.Success -> {
                    messages.show(messages.text(R.string.vm_settings_saved))
                    session.settingsSaved(currency, condition)
                    sync.stock()
                }
                is Outcome.Failure -> messages.show(messages.messageForSnackbar(r))
            }
        }
    }

    /** Afterward, settings again: the server resolves the effective condition. */
    override fun saveUserDefaultCondition(condition: Condition?) {
        viewModelScope.launch {
            when (val r = account.setUserDefaultCondition(condition)) {
                is Outcome.Success -> {
                    // The choice applies without a save button; without this message it stayed unclear whether it arrived.
                    messages.show(messages.text(R.string.vm_settings_saved))
                    session.loadSettings(account)
                }
                is Outcome.Failure -> messages.show(messages.messageForSnackbar(r)?.let { messages.text(R.string.vm_error, it) })
            }
        }
    }

    // ── Preisalarme ──────────────────────────────────────────────────────────

    override fun loadAlarmOverview() {
        viewModelScope.launch {
            // What's shown is the cache; without network, the last-fetched list plus a message.
            val r = alerts.refreshAlerts()
            if (r is Outcome.Failure) messages.show(messages.messageForSnackbar(r))
            val local = alerts.observeAlerts().first()
            if (r is Outcome.Success || local.state != null) {
                _alarmOverview.value = AlarmOverviewUiState(alerts = local.list, loaded = true)
            }
        }
    }

    override fun changeAlarmThreshold(setNumber: String, condition: Condition, direction: AlarmDirection, threshold: Money) {
        waitingThresholds.remove(setNumber to condition)?.cancel()
        if (!threshold.positive) {
            messages.show(messages.text(R.string.alerts_bad_value))
            return
        }
        alarmLock { alerts.setPriceAlarm(setNumber, direction, threshold, condition) }
    }

    /** Typed thresholds waiting out their quiet period — one per (set, condition). */
    private val waitingThresholds = mutableMapOf<Pair<String, Condition>, Job>()

    /**
     * Saves while typing, debounced like in the set detail (AlarmInput.QUIET_MS): every alert field behaves
     * the same, without a save button. In the ViewModel, so the input survives leaving the page. An empty
     * field doesn't delete here — the trash icon next to it is for that.
     */
    override fun setAlarmThreshold(setNumber: String, condition: Condition, direction: AlarmDirection, raw: String) {
        val key = setNumber to condition
        waitingThresholds.remove(key)?.cancel()
        val threshold = AlarmInput.number(raw) ?: return
        waitingThresholds[key] = viewModelScope.launch {
            delay(AlarmInput.QUIET_MS)
            waitingThresholds.remove(key)
            changeAlarmThreshold(setNumber, condition, direction, threshold)
        }
    }

    override fun deleteAlarm(setNumber: String, condition: Condition): Unit =
        alarmLock { alerts.deletePriceAlert(setNumber, condition) }

    override fun alarmDeleteReserve(alert: PriceAlertView): Unit = alarmDelete.reserve(alert)

    /** Without a hyphen, the first version applies ("10294" → "10294-1"), as when entering. */
    override fun createAlarm(setNumber: String, condition: Condition, direction: AlarmDirection, raw: String) {
        val number = setNumber.trim().let { if (it.isBlank() || it.contains('-')) it else "$it-1" }
        val threshold = AlarmInput.number(raw)
        if (number.isBlank() || threshold == null || !threshold.positive) {
            messages.show(
                messages.text(R.string.alerts_bad_value)
            )
            return
        }
        alarmLock { alerts.setPriceAlarm(number, direction, threshold, condition) }
    }

    /** Change and delete: call, report, refresh the overview if it's already showing. */
    private fun alarmLock(perform: suspend () -> Outcome<Unit>) {
        viewModelScope.launch {
            when (val r = perform()) {
                is Outcome.Success -> Unit
                is Outcome.Failure -> messages.show(messages.messageForSnackbar(r))
            }
            alertsNew()
        }
    }

    /** Fresh from the server, even after writing it ourselves: the price run sets the trigger, not the app. */
    private fun alertsNew(): Unit = if (_alarmOverview.value.loaded) loadAlarmOverview() else Unit

    // ── Lagerorte ────────────────────────────────────────────────────────────

    override fun createLocation(name: String): Unit = locationLock { parts.createLocation(name).evaluate() }

    /** Renaming changes what's on sets, parts and figures; the repository pulls the cache along. */
    override fun renameLocation(id: Int, name: String) {
        val old = filter.storageState.value.own.firstOrNull { it.id == id }?.name.orEmpty()
        locationLock { parts.renameLocation(id, old, name).evaluate() }
    }

    /** The star: if the location is already the default, a second tap takes it away again. */
    override fun switchLocationDefault(id: Int, isDefault: Boolean): Unit =
        locationLock { parts.setLocationDefault(if (isDefault) null else id).evaluate() }

    override fun locationDeleteReserve(location: LocationEntryView): Unit = locationRoute.reserve(location)

    override fun deleteLocation(id: Int): Unit = locationLock { parts.deleteLocation(id).evaluate() }

    private fun locationLock(perform: suspend () -> Pair<Boolean, String?>) {
        viewModelScope.launch {
            val (succeeded, error) = perform()
            if (!succeeded) {
                messages.show(error)
                return@launch
            }
            filter.ownLocationsNew()
            // A rename moves the occupancy to the new name.
            loadOccupancy()
        }
    }

    /** A rejection carries the server's message; an error with no message stays silent. */
    private fun Outcome<Unit>.evaluate(): Pair<Boolean, String?> = when (this) {
        is Outcome.Success -> true to null
        is Outcome.Failure -> false to messages.messageForSnackbar(this)
    }
}

/** The overview without the alert that waits for "Undo"; set and condition are its key. */
private fun withoutAlarm(overview: AlarmOverviewUiState, gone: PriceAlertView?): AlarmOverviewUiState =
    if (gone == null) {
        overview
    } else {
        overview.copy(alerts = overview.alerts.filterNot { it.setNumber == gone.setNumber && it.condition == gone.condition })
    }
