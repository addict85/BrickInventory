package ch.brickinventoryapp.management.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.account.ManagementRepository
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.management.ui.ManagementUiState
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.ApiLimitsView
import ch.brickinventoryapp.model.domain.BackgroundView
import ch.brickinventoryapp.model.domain.BricksetEntryView
import ch.brickinventoryapp.model.domain.CacheMetricsView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.JobStateView
import ch.brickinventoryapp.model.domain.ScheduleView
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.PageState
import ch.brickinventoryapp.state.ui.errorMessage
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.viewmodel.DeletionMark
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.dataOrNull
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * What the monitoring screen knows from the server — server data only. What is
 * currently being edited (expanded, a half-typed number) stays in the composable, in
 * `rememberSaveable`.
 */
public data class MonitoringUiState(
    val jobs: Map<String, JobStateView> = emptyMap(),
    /**
     * Schedule per job, with the same answer as `jobs` (`schedules`): so that the app
     * shows when a job runs next, and can change it.
     */
    val jobSchedules: Map<String, ScheduleView> = emptyMap(),
    val queue: Load<List<BricksetEntryView>> = Load.Data(emptyList()),
    /** What a running or just-started button shows instead of its label. */
    val buttons: Map<Jobstart, Message> = emptyMap(),
    val updated: Boolean = false,
    val cacheStats: CacheMetricsView? = null,
    val apiLimits: ApiLimitsView? = null,
    val cacheTtl: String = "24",
    val defaultState: Condition = Condition.NEW,
    /** The theme the admin sets for everyone — not the account's own. */
    val defaultDesign: Design? = null,
    /** Cache numbers, limits, cache duration and defaults: a failure keeps the last values and offers a retry. */
    val settingsFetch: Load<Unit> = Load.Data(Unit),
    /** The server said `only_admins`: the poll loop stops instead of being rejected again every 5 s. */
    val accessRevoked: Boolean = false,
)

private const val LOG_MINUTES = "monitoring.logMinutes"

/** The background work (job table); the view stays up while it is being fetched anew. */
public data class BackgroundUiState(
    val view: BackgroundView? = null,
    val fetch: Load<Unit> = Load.Data(Unit),
)

/**
 * The monitoring screen fetches its data through this ViewModel instead of from the composables,
 * so that the loading logic can be checked without a Compose runtime. Settings, defaults,
 * background work and the Brickset queue are collaborators on the same page state.
 */
@HiltViewModel
public class MonitoringViewModel @Inject constructor(
    private val admin: ManagementRepository,
    account: AccountRepository,
    private val messages: MessageChannel,
    private val saved: SavedStateHandle,
) : ViewModel(), MonitoringActions {

    private val _state = MutableStateFlow(MonitoringUiState())
    private val page = MonitoringPage(admin, account, messages, PageState(_state), viewModelScope)

    internal val settings = MonitoringSettings(page)
    internal val defaults = MonitoringDefaults(page)
    internal val jobs = BackgroundJobs(page)
    internal val queue = BricksetQueue(page)

    /** The state as it is, without loading on showing: for the polling helpers and the tests. */
    internal val current: StateFlow<MonitoringUiState> = _state.asStateFlow()

    /** A queue entry removed in the list; the server forgets it only when the snackbar ends without „undo“. */
    public val queueRemoval: DeletionMark<String> = DeletionMark(viewModelScope) { queue.remove(it) }

    /** Whoever opens monitoring gets cache, limits and the design default fresh. */
    public val state: StateFlow<MonitoringUiState> = combine(_state, queueRemoval.value) { s, gone -> withoutQueueEntry(s, gone) }
        .refreshingOn(flowOf(Unit)) {
            settings.load()
            defaults.loadDesignDefault()
        }
        .stateIn(viewModelScope, WHILE_SHOWN, _state.value)

    /** The server log — its own flow, it only loads on request. */
    private val _managementState = MutableStateFlow(ManagementUiState(logMinutes = saved[LOG_MINUTES] ?: ManagementUiState().logMinutes))
    public val managementState: StateFlow<ManagementUiState> = _managementState.asStateFlow()

    public val background: StateFlow<BackgroundUiState> = jobs.background

    internal suspend fun loadLog(minutes: Int) {
        _managementState.update { it.copy(fetch = Load.Loads, logMinutes = minutes) }
        // The chosen window survives a process death: reopening the log fetches the same span.
        saved[LOG_MINUTES] = minutes
        when (val r = admin.getLog(minutes)) {
            is Outcome.Success -> _managementState.update { it.copy(log = r.data, fetch = Load.Data(Unit)) }
            is Outcome.Failure -> _managementState.update { it.copy(fetch = loadError(r)) }
        }
    }

    override fun chooseLog(minutes: Int) {
        viewModelScope.launch { loadLog(minutes) }
    }

    /**
     * Keeps jobs and background work current until the caller ends (the page
     * is no longer visible) or the server denies admin rights; otherwise
     * every further tick would just fetch another 403.
     */
    public suspend fun holdCurrent() {
        while (!_state.value.accessRevoked) {
            loadJobs()
            loadBackground()
            delay(TICK_MS)
        }
    }

    public suspend fun loadBackground(): Unit = jobs.load()

    // In the viewModelScope, not the screen's scope: leaving the page
    // does not abort the action, and the sentence does not bypass the state.
    override fun cancelJob(id: String): Unit = report { jobs.requestJobCancel(id) }
    override fun retryJob(id: String): Unit = report { jobs.repeatJob(id) }
    override fun jobKindStart(kind: String, name: String): Unit = report { jobs.startJobKind(kind, name) }
    override fun clearJobKind(kind: String): Unit = report { jobs.emptyJobKind(kind) }

    private fun report(action: suspend () -> Message) {
        viewModelScope.launch { messages.show(action()) }
    }

    /** All settings of the page again, after one of them failed. */
    public fun reloadSettings() {
        viewModelScope.launch {
            settings.load()
            defaults.loadDesignDefault()
        }
    }

    override fun refresh() {
        viewModelScope.launch { loadJobs() }
    }

    internal suspend fun loadJobs() {
        _state.update { it.copy(updated = true) }
        val r = admin.getJobs()
        _state.update {
            if (r is Outcome.Success) {
                it.copy(jobs = r.data.jobs, jobSchedules = r.data.schedules, updated = false)
            } else {
                it.copy(updated = false, accessRevoked = it.accessRevoked || revoked(r))
            }
        }
    }

    override fun showQueue() {
        viewModelScope.launch { queue.load() }
    }

    override fun retry(setNumber: String): Unit = queue.retry(setNumber)
    override fun remove(setNumber: String): Unit = queueRemoval.reserve(setNumber)

    /**
     * A start button shows "starting…", then for four seconds after success what happened, then
     * its label again; a failure goes into the snackbar as a message. It is disabled
     * before the launch, otherwise a double tap would start it twice.
     */
    override fun launch(job: Jobstart) {
        if (job in _state.value.buttons) return
        setButton(job, Message.Resource(if (job == Jobstart.INSTRUCTIONS) R.string.common_loading else R.string.monitoring_starting))
        viewModelScope.launch {
            when (val r = startJob(job)) {
                is Outcome.Failure -> {
                    setButton(job, null)
                    val sentence = if (job == Jobstart.INSTRUCTIONS) R.string.monitoring_reimport_error else R.string.monitoring_start_error
                    messages.show(Message.Resource(sentence, listOf(errorMessage(r))))
                }
                is Outcome.Success -> {
                    setButton(job, r.data)
                    delay(STARTED_MS)
                    setButton(job, null)
                }
            }
        }
    }

    private fun setButton(job: Jobstart, state: Message?) =
        _state.update { it.copy(buttons = if (state == null) it.buttons - job else it.buttons + (job to state)) }

    /** Starts the job; returns what the button shows afterward, or the failure with its cause. */
    internal suspend fun startJob(job: Jobstart): Outcome<Message> {
        val started = Message.Resource(R.string.monitoring_started)
        return when (job) {
            Jobstart.CSV_RECONCILE -> admin.triggerCsvSync().then { Message.Resource(R.string.monitoring_sync_started_short) }
            Jobstart.PRICE_RUN -> admin.triggerPriceJob().then { started }
            Jobstart.STOCK_IMAGES -> admin.redownloadMissingImages().then { started }
            // The catalog's images, not the stock's next to it.
            Jobstart.CATALOG_IMAGES -> admin.queueCatalogImages().then { started }
            Jobstart.INSTRUCTIONS -> admin.reimportInstructions()
                .then { Message.Quantity(R.plurals.monitoring_reimport_enqueued, it) }
        }
    }

    /**
     * Set a job's schedule and fetch it anew, because the server normalizes it ("7:5" →
     * "07:05", at least five minutes): it should show what applies.
     */
    override fun setSchedule(name: String, time: String?, minutes: Int?) {
        page.saved { setJobSchedule(name, time, minutes) }
    }

    internal suspend fun setJobSchedule(name: String, time: String? = null, minutes: Int? = null): Outcome<Unit> {
        val r = admin.setJobSchedule(name, time, minutes)
        if (r is Outcome.Success) loadJobs()
        return r
    }
}

/** What a started job shows on its button, the failure passed on unchanged with its cause. */
private inline fun <T, R> Outcome<T>.then(f: (T) -> R): Outcome<R> = when (this) {
    is Outcome.Success -> Outcome.Success(f(data))
    is Outcome.Failure -> this
}

/** Spacing of the polls, for as long as monitoring is visible. */
private const val TICK_MS = 5_000L

/** For this long, a start button shows that it has started. */
private const val STARTED_MS = 4_000L

/** The queue without the entry that waits for „undo“. */
private fun withoutQueueEntry(state: MonitoringUiState, gone: String?): MonitoringUiState {
    val entries = state.queue.dataOrNull() ?: return state
    return if (gone == null) state else state.copy(queue = Load.Data(entries.filter { it.setNumber != gone }))
}
