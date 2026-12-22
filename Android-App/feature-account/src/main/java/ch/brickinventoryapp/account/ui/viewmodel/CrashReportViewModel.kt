package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.util.CrashReports
import ch.brickinventoryapp.state.ui.viewmodel.DeletionMark
import ch.brickinventoryapp.state.ui.viewmodel.Requests
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** The newest crash report of this device, read off the main thread while settings are shown (up to 64 KB). */
@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
public class CrashReportViewModel @Inject constructor(
    private val reports: CrashReports,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) : ViewModel() {

    private val changed = Requests()

    /** The report the person deleted; the file goes only when the snackbar ends without „undo“. */
    public val removal: DeletionMark<String> = DeletionMark(viewModelScope) {
        withContext(io) { reports.delete() }
        changed.request()
    }

    public val latest: StateFlow<String?> = combine(
        merge(flowOf(Unit), changed).mapLatest { withContext(io) { reports.latest() } },
        removal.value,
    ) { report, gone -> report.takeUnless { it == gone } }
        .stateIn(viewModelScope, WHILE_SHOWN, null)

    public fun delete() {
        latest.value?.let(removal::reserve)
    }
}
